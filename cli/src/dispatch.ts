import { basename } from 'node:path'
import { agentIdentity } from './protocol/identity.js'
import { MAX_TEXT_BYTES, utf8Bytes } from './protocol/limits.js'
import type { AgentStatus } from './protocol/types.js'
import { settled } from './servers/client.js'
import type { OwnedServer } from './commands/command.js'

// A request as its way in hands it over. conversation names the one it belongs to: a Slack thread, say. say takes what
// the asker should read, in markdown. before gives what was said before the request, oldest first: all of it, or only
// what came after an earlier request's mark, which the agent answering already has.
export type Request = { conversation: string; text: string; say: (markdown: string) => Promise<void>
  from?: string; mark?: string; before?: (after?: string) => Promise<string> }

const ASK = 'You route requests to agents. Choose the one agent below whose work this request is, from what each is for, ' +
  'the folder it works in and what was said before the request. Answer with one line of JSON and nothing else: ' +
  '{"agent":"<its id>","why":"<a short reason>"}, or {"agent":null,"why":"<why none fits>"} when none does. ' +
  'Do not do the request yourself.'
const CONVERSATIONS = 1000
// What was said before a request is cut to its latest part, so that it fits a message with room for the request.
const BEFORE_BYTES = 16384

// Where requests come in for the agents of one server, whatever brought them: Slack is one way in. A request goes to
// the agent its text starts with, else to the one already answering in its conversation, else to the one the
// dispatcher picks. The dispatcher and the agent are told what was said before it and who asks. The asker is told who
// took it and why, then the reply.
export class Desk {
  // Which agent answers in each conversation, so it stays in one agent's session, and the mark of the last request it
  // took there: the latest conversations, while this runs.
  private answering = new Map<string, { id: string; mark?: string }>()

  constructor(private server: OwnedServer, private dispatcher: string, private log: (line: string) => void) {}

  async take(r: Request): Promise<void> {
    const { conversation, say } = r
    try {
      if (!r.text.trim()) return await say('Tell me what to do, and I find the agent for it. Start with an address, like `app@laptop`, to choose it yourself.')
      const { client, owner, name } = this.server
      const all = await client.list(owner)
      const named = addressed(r.text), last = this.answering.get(conversation)
      const known = all.find((a) => a.id === (named?.id ?? last?.id))
      if (named && !known) return await say(`No agent is called ${named.address} on ${name}.${this.online(all)}`)
      const before = await this.before(r, known && known.id === last?.id ? last.mark : undefined)
      const picked = known ? { agent: known, why: '' } : await pick(this.server, this.dispatcher, all, (ask) => message(ask, r.text, r.from, before))
      if (!picked.agent) return await say(`No agent takes this: ${picked.why}.${this.online(all)}`)
      const { agent, why } = picked
      const sent = await client.send(owner, agent.id, message('', named?.text ?? r.text, r.from, before), 0)
      this.remember(conversation, { id: agent.id, mark: r.mark })
      await say(agent.online ? `**${agent.address}** is on it${why ? `: ${why}` : '.'}`
        : `**${agent.address}** is offline; it takes this when it is back.`)
      const done = await settled(client, owner, agent.id, sent)
      await say(done.status === 'failed' ? `**${agent.address}** failed: ${done.error ?? 'failed'}` : done.reply || '(no reply)')
    } catch (err) {
      this.log(`A request was not answered: ${(err as Error).message}`)
      await say(`Something went wrong: ${(err as Error).message}`).catch(() => {})
    }
  }

  // A request is still taken when what was said before it cannot be read: the agent can ask.
  private async before(r: Request, after: string | undefined): Promise<string> {
    return await r.before?.(after).catch((err: unknown) => {
      this.log(`What was said before a request could not be read: ${(err as Error).message}`)
      return ''
    }) ?? ''
  }

  private remember(conversation: string, answering: { id: string; mark?: string }) {
    this.answering.delete(conversation)
    this.answering.set(conversation, answering)
    if (this.answering.size > CONVERSATIONS) this.answering.delete(this.answering.keys().next().value!)
  }

  private online(all: AgentStatus[]): string {
    const roster = candidates(all, this.dispatcher)
    return roster.length ? ` Online now:\n${roster.map((a) => `- \`${a.address}\`${a.about ? `: ${a.about}` : ''}`).join('\n')}\n\n` +
      'Start a message with one of these addresses to send it there.' : ''
  }
}

const candidates = (all: AgentStatus[], dispatcher: string) => all.filter((a) => a.online && a.id !== dispatcher)

// The dispatcher is an agent like any other: it is asked which of the agents online should take the request, and its
// answer, with its reason, stays in its conversation. When it picks no one, or cannot be asked, why says so.
// request is given what the dispatcher is asked, and answers the whole message: that, then the request.
export async function pick(server: OwnedServer, dispatcher: string, all: AgentStatus[], request: (ask: string) => string): Promise<{ agent: AgentStatus | null; why: string }> {
  const roster = candidates(all, dispatcher)
  if (!roster.length) return { agent: null, why: 'no agent is online' }
  const asks = all.find((a) => a.id === dispatcher), name = asks?.address ?? dispatcher
  if (!asks?.online) return { agent: null, why: `the dispatcher ${name} is not online` }
  const agents = roster.map((a) => ({ id: a.id, address: a.address, about: a.about, folder: a.cwd && basename(a.cwd), harness: a.harness, queued: a.queued }))
  const asked = await settled(server.client, server.owner, dispatcher, await server.client.send(server.owner, dispatcher,
    request(`${ASK}\n\nAgents:\n${JSON.stringify(agents)}\n\n`), 60))
  if (asked.status === 'failed') return { agent: null, why: `the dispatcher ${name} failed: ${asked.error ?? 'failed'}` }
  const answer = lastAnswer(asked.reply ?? '')
  const agent = roster.find((a) => a.id === answer?.agent) ?? null
  const why = typeof answer?.why === 'string' ? answer.why.trim().replace(/[.!]+$/, '') : ''
  return { agent, why: why || (agent ? '' : 'the dispatcher named no agent online') }
}

function lastAnswer(reply: string): { agent?: unknown; why?: unknown } | undefined {
  for (const raw of (reply.match(/\{[^{}]*\}/g) ?? []).reverse()) {
    try {
      const j = JSON.parse(raw) as { agent?: unknown; why?: unknown }
      if ('agent' in j) return j
    } catch { /* not the answer */ }
  }
  return undefined
}

// One message, starting with ask, with the request as an agent reads it: what was said before it, when anything was,
// cut to what the message has room for, and who asks, when that is known. A request alone is sent as it is.
function message(ask: string, text: string, from: string | undefined, before: string): string {
  const framed = (said: string) => ask + (said ? `What was said before this request, oldest first:\n${said}\n\n` : '') +
    (said || from || ask ? `The request${from ? `, from ${from}` : ''}:\n` : '') + text
  return framed(latest(before, Math.min(BEFORE_BYTES, MAX_TEXT_BYTES - utf8Bytes(framed('x')))))
}

// The end of what was said, from the start of a line, in at most this many bytes of UTF-8.
function latest(said: string, bytes: number): string {
  if (utf8Bytes(said) <= bytes) return said
  const note = '(earlier messages left out)\n'
  let rest = said
  while (rest && utf8Bytes(note + rest) > bytes) rest = rest.slice(Math.ceil((utf8Bytes(note + rest) - bytes) / 3))
  return rest && note + rest.slice(rest.indexOf('\n') + 1)
}

function addressed(text: string): { id: string; address: string; text: string } | undefined {
  const m = /^([^\s@]+)@([^\s:,]+)[:,]?\s+([\s\S]+)$/.exec(text)
  const named = m && agentIdentity(m[1], m[2])
  return named && !('error' in named) ? { ...named, text: m[3].trim() } : undefined
}
