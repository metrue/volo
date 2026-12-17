import { basename } from 'node:path'
import { parseEvent } from './adapters/progress.js'
import { agentIdentity } from './protocol/identity.js'
import { fit, MAX_TEXT_BYTES, utf8Bytes } from './protocol/limits.js'
import type { AgentStatus } from './protocol/types.js'
import { settled } from './servers/client.js'
import type { OwnedServer } from './commands/command.js'

// A request as its way in hands it over. say takes what the asker should read, in markdown. before gives the
// conversation the request came from, oldest first: a Slack thread, say.
export type Said = { from: string; text: string }
export type Request = { text: string; say: (markdown: string) => Promise<void>; from?: string; before?: () => Promise<Said[]> }

const ASK = 'You are the dispatcher: you read a request and the conversation it came from, and hand it to the one agent ' +
  'below whose work it is, going by what each is for and the folder it works in. Answer with one line of JSON, ' +
  '{"agent":"<its id>","why":"<a short reason>"}, or {"agent":null,"why":"<why none fits>"} when none does. Under that ' +
  'line, write the brief for the agent: what to do, what was decided, and what else in the conversation matters to it. ' +
  'The agent reads your brief, then the conversation and the request. When the conversation shows an agent already at ' +
  'work on this, keep it with that agent unless the request is for another, and brief it on what is new. Do not do ' +
  'the request yourself.'
const BRIEF = 'The dispatcher\'s brief of what was said before this request:', SAID = 'What was said before this request, oldest first:',
  LEFT_OUT = '(earlier messages left out)'

// Where requests come in for the agents of one server, whatever brought them: Slack is one way in. A request that
// starts with an agent's address goes there. Any other goes to the dispatcher first, and then to the agent the
// dispatcher picks, with the dispatcher's brief. Both are sent the conversation the request came from: a brief is one
// reading of it, and the agent acts on what was said. The asker is told who took it and why, then the reply. A later
// request is dispatched the same way: its conversation shows who took the earlier ones.
export class Desk {
  constructor(private server: OwnedServer, private dispatcher: string, private log: (line: string) => void) {}

  async take(r: Request): Promise<void> {
    const { say } = r
    try {
      if (!r.text.trim()) return await say('Tell me what to do, and I find the agent for it. Start with an address, like `app@laptop`, to choose it yourself.')
      const { client, owner, name } = this.server
      const all = await client.list(owner)
      const named = addressed(r.text), known = named && all.find((a) => a.id === named.id)
      if (named && !known) return await say(`No agent is called ${named.address} on ${name}.${this.online(all)}`)
      const said = await this.before(r)
      const picked: Picked = known ? { agent: known, why: '' }
        : await pick(this.server, this.dispatcher, all, (ask) => message(ask, r.text, r.from, said))
      if (!picked.agent) return await say(`No agent takes this: ${picked.why}.${this.online(all)}`)
      const { agent, why, brief } = picked
      const sent = await client.send(owner, agent.id, message('', named?.text ?? r.text, r.from, said, brief), 0)
      await say(agent.online ? `**${agent.address}** is on it${why ? `: ${why}` : '.'}`
        : `**${agent.address}** is offline; it takes this when it is back.`)
      const done = await settled(client, owner, agent.id, sent)
      await say(done.status === 'failed' ? `**${agent.address}** failed: ${done.error ?? 'failed'}` : done.reply || '(no reply)')
    } catch (err) {
      this.log(`A request was not answered: ${(err as Error).message}`)
      await say(`Something went wrong: ${(err as Error).message}`).catch(() => {})
    }
  }

  // A request is still taken when the conversation it came from cannot be read: the agent can ask.
  private async before(r: Request): Promise<Said[]> {
    return await r.before?.().catch((err: unknown) => {
      this.log(`What was said before a request could not be read: ${(err as Error).message}`)
      return []
    }) ?? []
  }

  private online(all: AgentStatus[]): string {
    const roster = candidates(all, this.dispatcher)
    return roster.length ? ` Online now:\n${roster.map((a) => `- \`${a.address}\`${a.about ? `: ${a.about}` : ''}`).join('\n')}\n\n` +
      'Start a message with one of these addresses to send it there.' : ''
  }
}

const candidates = (all: AgentStatus[], dispatcher: string) => all.filter((a) => a.online && a.id !== dispatcher)

type Picked = { agent: AgentStatus | null; why: string; brief?: string }

// The dispatcher is an agent like any other: it is asked which of the agents online should take the request and what
// that agent needs to know, and its answer stays in its conversation. When it picks no one, or cannot be asked, why
// says so. request is given what the dispatcher is asked, and answers the whole message: that, then the request.
export async function pick(server: OwnedServer, dispatcher: string, all: AgentStatus[], request: (ask: string) => string): Promise<Picked> {
  const roster = candidates(all, dispatcher)
  if (!roster.length) return { agent: null, why: 'no agent is online' }
  const asks = all.find((a) => a.id === dispatcher), name = asks?.address ?? dispatcher
  if (!asks?.online) return { agent: null, why: `the dispatcher ${name} is not online` }
  const agents = roster.map((a) => ({ id: a.id, address: a.address, about: a.about, folder: a.cwd && basename(a.cwd), harness: a.harness, queued: a.queued }))
  const asked = await settled(server.client, server.owner, dispatcher, await server.client.send(server.owner, dispatcher,
    request(`${ASK}\n\nAgents:\n${JSON.stringify(agents)}\n\n`), 60))
  if (asked.status === 'failed') return { agent: null, why: `the dispatcher ${name} failed: ${asked.error ?? 'failed'}` }
  const answer = answered(asked.reply ?? '')
  const agent = roster.find((a) => a.id === answer?.agent) ?? null
  const why = typeof answer?.why === 'string' ? answer.why.trim().replace(/[.!]+$/, '') : ''
  return agent ? { agent, why, brief: answer?.brief } : { agent, why: why || 'the dispatcher named no agent online' }
}

// The dispatcher's answer: the first line that holds {"agent": …}, and the brief under it.
function answered(reply: string): { agent?: unknown; why?: unknown; brief: string } | undefined {
  const lines = reply.split('\n')
  for (const [i, line] of lines.entries()) {
    for (const raw of line.match(/\{[^{}]*\}/g) ?? []) {
      const j = parseEvent(raw)
      if (j && 'agent' in j) return { ...j, brief: lines.slice(i + 1).join('\n').trim() }
    }
  }
  return undefined
}

// One message: ask, the dispatcher's brief when there is one, the conversation the request came from, then the request
// and who asks, when that is known. Where the message has no room for all of it, the brief is cut to its start, in at
// most half the room, and the conversation to its latest messages. A request alone is sent as it is.
function message(ask: string, text: string, from: string | undefined, said: Said[], brief = ''): string {
  const request = (said.length || brief || from || ask ? `The request${from ? `, from ${from}` : ''}:\n` : '') + text
  const room = MAX_TEXT_BYTES - utf8Bytes(`${ask}${BRIEF}\n\n\n${SAID}\n${LEFT_OUT}\n\n\n${request}`)
  const start = fit(brief, room / 2), lines = latest(said.map((s) => `${s.from}: ${s.text}`), room - utf8Bytes(start))
  return ask + (start ? `${BRIEF}\n${start}\n\n` : '') + (lines ? `${SAID}\n${lines}\n\n` : '') + request
}

// The latest messages that fit in this many bytes together, each whole, under a note when earlier ones are left out.
function latest(messages: string[], bytes: number): string {
  let first = messages.length
  while (first > 0 && (bytes -= utf8Bytes(messages[first - 1]) + 1) >= 0) first--
  return [...(first ? [LEFT_OUT] : []), ...messages.slice(first)].join('\n')
}

function addressed(text: string): { id: string; address: string; text: string } | undefined {
  const m = /^([^\s@]+)@([^\s:,]+)[:,]?\s+([\s\S]+)$/.exec(text)
  const named = m && agentIdentity(m[1], m[2])
  return named && !('error' in named) ? { ...named, text: m[3].trim() } : undefined
}
