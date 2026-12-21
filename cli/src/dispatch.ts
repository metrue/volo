import { basename } from 'node:path'
import { parseEvent } from './adapters/progress.js'
import { agentIdentity } from './protocol/identity.js'
import { fit, MAX_TEXT_BYTES, utf8Bytes } from './protocol/limits.js'
import { duration } from './protocol/time.js'
import type { AgentStatus, Message } from './protocol/types.js'
import { settled } from './servers/client.js'
import type { OwnedServer } from './commands/command.js'

// A request as its way in hands it over. say takes what the asker should read, in markdown, and show what they see
// while they wait for it: a line of plain text that goes on from the name of whoever shows it, each replacing the
// last, and shown again at least every minute. before gives the conversation the request came from, oldest first: a
// Slack thread, say. overheard says nobody addressed it to the agents: it may be no request at all.
export type Said = { from: string; text: string }
type Tell = (text: string) => Promise<void>
// Told what a read of a turn the asker waits on found, it shows them, and says how many seconds the next read may wait.
type Follow = (m: Message) => Promise<number>
export type Request = { text: string; say: Tell; show: Tell; from?: string; before?: () => Promise<Said[]>; overheard?: boolean }

const ASK = 'You are the dispatcher: you read a request and the conversation it came from, and hand it to the one agent ' +
  'below whose work it is, going by what each is for and the folder it works in. Answer with one line of JSON, ' +
  '{"agent":"<its id>","why":"<a short reason>"}, or {"agent":null,"why":"<why none fits>"} when none does. Under that ' +
  'line, write the brief for the agent: what to do, what was decided, and what else in the conversation matters to it. ' +
  'The agent reads your brief, then the conversation and the request. When the conversation shows an agent already at ' +
  'work on this, keep it with that agent unless the request is for another, and brief it on what is new. Do not do ' +
  'the request yourself.'
const OVERHEARD = 'Nobody addressed this request to the agents: they overheard it. Hand it over only when it asks ' +
  'something of them or goes on with their work. When it is people talking to each other, thanks or a remark, answer ' +
  '{"agent":null,"why":"<why it is not for them>"}: nothing is then said back.\n\n'
const BRIEF = 'The dispatcher\'s brief of what was said before this request:', SAID = 'What was said before this request, oldest first:',
  LEFT_OUT = '(earlier messages left out)'

// Where requests come in for the agents of one server, whatever brought them: Slack is one way in. A request that
// starts with an agent's address goes there. Any other goes to the dispatcher first, and then to the agent the
// dispatcher picks, with the dispatcher's brief. Both are sent the conversation the request came from: a brief is one
// reading of it, and the agent acts on what was said. While they wait, the asker is shown who has it and for how long;
// then they are told the reply, under the agent's address. A later request is dispatched the same way: its
// conversation shows who answered the earlier ones. What was only overheard is the dispatcher's to judge, whatever it
// starts with: until an agent has it, nothing is said or shown.
export class Desk {
  constructor(private server: OwnedServer, private dispatcher: string, private log: (line: string) => void) {}

  async take(r: Request): Promise<void> {
    // The reply matters more than what is shown before it.
    const show: Tell = (status) => r.show(status).catch((err: unknown) => this.log(`What a request shows was not shown: ${(err as Error).message}`))
    let say: Tell = r.overheard ? async () => {} : r.say
    try {
      if (!r.text.trim()) return await say('Tell me what to do, and I find the agent for it. Start with an address, like `app@laptop`, to choose it yourself.')
      const { client, owner, name } = this.server
      const all = await client.list(owner)
      const named = r.overheard ? undefined : addressed(r.text), known = named && all.find((a) => a.id === named.id)
      if (named && !known) return await say(`No agent is called ${named.address} on ${name}.${this.online(all)}`)
      const said = await before(r, this.log)
      const picked: Picked = known ? { agent: known }
        : await pick(this.server, this.dispatcher, all, (ask) => message(ask + (r.overheard ? OVERHEARD : ''), r.text, r.from, said), r.overheard ? undefined : finding(show))
      if (!picked.agent && r.overheard) return this.log(`What was overheard was left alone: ${picked.why}`)
      if (!picked.agent) return await say(`No agent takes this: ${picked.why}.${this.online(all)}`)
      say = r.say
      const { agent, brief } = picked
      const sent = await client.send(owner, agent.id, message('', named?.text ?? r.text, r.from, said, brief), 0)
      const done = await settled(client, owner, agent.id, sent, working(agent, show))
      await say(answer(agent.address, done.status === 'failed' ? done.error ?? 'failed' : undefined, done.reply))
    } catch (err) {
      this.log(`A request was not answered: ${(err as Error).message}`)
      await say(`Something went wrong: ${(err as Error).message}`).catch(() => {})
    }
  }

  private online(all: AgentStatus[]): string {
    const roster = candidates(all, this.dispatcher)
    return roster.length ? ` Online now:\n${roster.map((a) => `- \`${a.address}\`${a.about ? `: ${a.about}` : ''}`).join('\n')}\n\n` +
      'Start a message with one of these addresses to send it there.' : ''
  }
}

// A request is still taken when the conversation it came from cannot be read: the agent can ask.
export async function before(r: Pick<Request, 'before'>, log: (line: string) => void): Promise<Said[]> {
  return await r.before?.().catch((err: unknown) => {
    log(`What was said before a request could not be read: ${(err as Error).message}`)
    return []
  }) ?? []
}

// What the asker reads once an agent is done with their request: its reply, or why it failed, under its name.
export const answer = (who: string, failed: string | undefined, reply?: string) =>
  failed ? `**${who}** failed: ${failed}` : `**${who}**:\n\n${reply || '(no reply)'}`

const candidates = (all: AgentStatus[], dispatcher: string) => all.filter((a) => a.online && a.id !== dispatcher)

// How long something has lasted, after lead, once that is a second or more.
const lasting = (lead: string, ms: number) => ms < 1000 ? '' : lead + duration(ms)
// How many seconds may pass before what has lasted ms is read again: as long as its time takes to change as duration
// writes it, in seconds for a minute and in minutes after that.
const pace = (ms: number) => ms < 60_000 ? 10 : 60

// What the asker is shown while the dispatcher picks.
function finding(show: Tell): Follow {
  const asked = Date.now()
  return async () => {
    const ms = Date.now() - asked
    await show(`is finding the agent for this…${lasting(' ', ms)}`)
    return pace(ms)
  }
}

// What the asker is shown while agent has their request: that it has it, and for how long it has worked, or waited in
// its inbox. A message says when it was sent and not when its turn began, so that is counted from when it was last
// seen waiting. An agent that was offline is said to be until it takes the request.
function working(agent: AgentStatus, show: Tell): Follow {
  const sent = Date.now()
  let queued = sent
  return async (m) => {
    const now = Date.now(), waits = m.status === 'queued'
    if (waits) queued = now
    const ms = now - (waits ? sent : queued)
    await show(!waits ? `has ${agent.address} working on it${lasting(' for ', ms)}`
      : agent.online ? `has ${agent.address} on it${lasting(', in its inbox for ', ms)}` : `waits for ${agent.address}, which is offline`)
    return pace(ms)
  }
}

type Picked = { agent: AgentStatus; brief?: string } | { agent: null; why: string }

// The dispatcher is an agent like any other: it is asked which of the agents online should take the request and what
// that agent needs to know, and its answer stays in its conversation. When it picks no one, or cannot be asked, why
// says so. request is given what the dispatcher is asked, and answers the whole message: that, then the request.
// follow is told each time the dispatcher is found still at it.
export async function pick(server: OwnedServer, dispatcher: string, all: AgentStatus[], request: (ask: string) => string,
  follow?: Follow): Promise<Picked> {
  const roster = candidates(all, dispatcher)
  if (!roster.length) return { agent: null, why: 'no agent is online' }
  const asks = all.find((a) => a.id === dispatcher), name = asks?.address ?? dispatcher
  if (!asks?.online) return { agent: null, why: `the dispatcher ${name} is not online` }
  const agents = roster.map((a) => ({ id: a.id, address: a.address, about: a.about, folder: a.cwd && basename(a.cwd), harness: a.harness, queued: a.queued }))
  const asked = await settled(server.client, server.owner, dispatcher, await server.client.send(server.owner, dispatcher,
    request(`${ASK}\n\nAgents:\n${JSON.stringify(agents)}\n\n`), 0), follow)
  if (asked.status === 'failed') return { agent: null, why: `the dispatcher ${name} failed: ${asked.error ?? 'failed'}` }
  const answer = answered(asked.reply ?? '')
  const agent = roster.find((a) => a.id === answer?.agent)
  const why = typeof answer?.why === 'string' ? answer.why.trim().replace(/[.!]+$/, '') : ''
  return agent ? { agent, brief: answer?.brief } : { agent: null, why: why || 'the dispatcher named no agent online' }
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
export function message(ask: string, text: string, from: string | undefined, said: Said[], brief = ''): string {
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
