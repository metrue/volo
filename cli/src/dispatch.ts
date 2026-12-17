import { basename } from 'node:path'
import { agentIdentity } from './protocol/identity.js'
import type { AgentStatus } from './protocol/types.js'
import { settled } from './servers/client.js'
import type { OwnedServer } from './commands/command.js'

export type Say = (markdown: string) => Promise<void>

const ASK = 'You route requests to agents. Choose the one agent below whose work this request is, from what each is for ' +
  'and the folder it works in. Answer with one line of JSON and nothing else: {"agent":"<its id>","why":"<a short reason>"}, ' +
  'or {"agent":null,"why":"<why none fits>"} when none does. Do not do the request yourself.'
const CONVERSATIONS = 1000

// Where requests come in for the agents of one server, whatever brought them: Slack is one way in. A request goes to
// the agent its text starts with, else to the one already answering in its conversation, else to the one the
// dispatcher picks. What the asker reads is said in markdown: who took it and why, then the reply.
export class Desk {
  // Which agent answers in each conversation, so it stays in one agent's session: the latest ones, while this runs.
  private answering = new Map<string, string>()

  constructor(private server: OwnedServer, private dispatcher: string, private log: (line: string) => void) {}

  // conversation is whatever names one for the way in: a Slack thread, say.
  async take(conversation: string, text: string, say: Say): Promise<void> {
    try {
      if (!text.trim()) return await say('Tell me what to do, and I find the agent for it. Start with an address, like `app@laptop`, to choose it yourself.')
      const { client, owner, name } = this.server
      const all = await client.list(owner)
      const named = addressed(text)
      const known = all.find((a) => a.id === (named?.id ?? this.answering.get(conversation)))
      if (named && !known) return await say(`No agent is called ${named.address} on ${name}.${this.online(all)}`)
      const picked = known ? { agent: known, why: '' } : await pick(this.server, this.dispatcher, all, text)
      if (!picked.agent) return await say(`No agent takes this: ${picked.why}.${this.online(all)}`)
      const { agent, why } = picked
      const sent = await client.send(owner, agent.id, named?.text ?? text, 0)
      this.remember(conversation, agent.id)
      await say(agent.online ? `**${agent.address}** is on it${why ? `: ${why}` : '.'}`
        : `**${agent.address}** is offline; it takes this when it is back.`)
      const done = await settled(client, owner, agent.id, sent)
      await say(done.status === 'failed' ? `**${agent.address}** failed: ${done.error ?? 'failed'}` : done.reply || '(no reply)')
    } catch (err) {
      this.log(`A request was not answered: ${(err as Error).message}`)
      await say(`Something went wrong: ${(err as Error).message}`).catch(() => {})
    }
  }

  private remember(conversation: string, id: string) {
    this.answering.delete(conversation)
    this.answering.set(conversation, id)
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
export async function pick(server: OwnedServer, dispatcher: string, all: AgentStatus[], request: string): Promise<{ agent: AgentStatus | null; why: string }> {
  const roster = candidates(all, dispatcher)
  if (!roster.length) return { agent: null, why: 'no agent is online' }
  const asks = all.find((a) => a.id === dispatcher), name = asks?.address ?? dispatcher
  if (!asks?.online) return { agent: null, why: `the dispatcher ${name} is not online` }
  const agents = roster.map((a) => ({ id: a.id, address: a.address, about: a.about, folder: a.cwd && basename(a.cwd), harness: a.harness, queued: a.queued }))
  const asked = await settled(server.client, server.owner, dispatcher, await server.client.send(server.owner, dispatcher,
    `${ASK}\n\nAgents:\n${JSON.stringify(agents)}\n\nRequest:\n${request}`, 60))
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

function addressed(text: string): { id: string; address: string; text: string } | undefined {
  const m = /^([^\s@]+)@([^\s:,]+)[:,]?\s+([\s\S]+)$/.exec(text)
  const named = m && agentIdentity(m[1], m[2])
  return named && !('error' in named) ? { ...named, text: m[3].trim() } : undefined
}
