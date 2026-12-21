import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { before, message, type Request, type Said } from '../dispatch.js'
import { NAME_RE } from '../protocol/identity.js'
import { ABOUT_CHARS, isProgress, MAX_TEXT_BYTES, MAX_WAIT_S } from '../protocol/limits.js'
import { duration } from '../protocol/time.js'
import type { Message, ReplyBody } from '../protocol/types.js'
import { ensureDir, home, readJson, writeFileAtomic } from '../state/files.js'
import type { Where } from './api.js'

// A request in an agent's mailbox, and the Slack thread its reply goes to. by: the agent that handed it on, when no
// person asked for it. pulledAt: when the agent first had it; steppedAt: its latest step on it. A mail replied to keeps no
// text: it stays only to say which agent its thread is with, and how it was answered (failed: with an error).
export type Mail = { id: string; agent: string; channel: string; thread: string; text: string; createdAt: number
  by?: string; pulledAt?: number; steppedAt?: number; replied?: true; failed?: true }
// How an agent is doing, as the bot sees it: online while it pulls, has pulled lately or works on a mail; the mail it
// works on, and when it last showed a step there; its mail of the day; the model of its last reply.
export type Health = { agent: string; about: string; online: boolean; lastSeen?: number; queued: number
  working?: { channel: string; thread: string; since: number; lastStep?: number }; replied: number; failed: number; model?: string }
type Seen = { about: string; lastSeen: number; model?: string }
// What the bot says in Slack about a mail: that its agent has it, the step it is on, and its reply.
export type Postman = { pulled(m: Mail): Promise<void>; stepped(m: Mail, line: string): Promise<void>; replied(m: Mail, r: ReplyBody): Promise<void> }
// A Slack thread as hand-offs need it: what was said there before a time, and a way to say more.
export type Room = { said(at: Where, before: number): Promise<Said[]>; say(at: Where, text: string): Promise<void> }

const KEEP_MS = 86_400_000
// Hand-offs in a thread since a person last asked there, past which the agents wait for one.
export const MAX_HANDOFFS = 20
const MAX_BODY_BYTES = 4 * MAX_TEXT_BYTES
// An agent waits up to MAX_WAIT_S for mail and pulls again at once: one not heard from for longer is gone. One that pulls
// was heard from when its pull began, so it is online all through it.
const GONE_MS = (MAX_WAIT_S + 15) * 1000
const NO_AGENT = 'No agent has pulled from the bot yet: "volo claude --channel slack=<this bot\'s URL>" starts one that does.'
const folder = () => join(home(), 'slack')
const mailFile = () => join(folder(), 'mail.json')

// Each agent's mail, oldest first, kept until a day after it came, replied or not. An agent has a mailbox once it has
// pulled from it, under the name it pulls with, and says what it does with each pull; nothing proves the name. A thread
// is with the agent of its latest mail.
// A mail stays its agent's next until the agent replies to it, so an agent that stops mid-turn is given it again.
export class Mailboxes {
  private mail = readJson<Mail[]>(mailFile()) ?? []
  private seen = new Map<string, Seen>()
  private waiting = new Set<() => void>()

  // Each agent, with what it says it does.
  team(): Array<[string, string]> {
    return [...new Set([...this.seen.keys(), ...this.fresh().map((m) => m.agent)])].sort().map((a) => [a, this.seen.get(a)?.about ?? ''])
  }

  agents(): string[] { return this.team().map(([a]) => a) }

  holder(w: Where): string | undefined { return this.in(w).at(-1)?.agent }

  // The mails handed on in the thread since a person last asked there.
  handOffs(w: Where): number {
    const thread = this.in(w)
    return thread.length - 1 - thread.findLastIndex((m) => !m.by)
  }

  put(m: Omit<Mail, 'id' | 'createdAt'>): Mail {
    const mail: Mail = { ...m, id: randomUUID(), createdAt: Date.now() }
    this.mail.push(mail)
    this.save()
    for (const wake of this.waiting) wake()
    return mail
  }

  find(agent: string, id: string): Mail | undefined { return this.mail.find((m) => m.id === id && m.agent === agent) }

  pulled(m: Mail) {
    m.pulledAt = Date.now()
    this.save()
  }

  stepped(m: Mail) {
    m.steppedAt = Date.now()
  }

  answered(m: Mail, r: ReplyBody) {
    Object.assign(m, { replied: true, text: '' }, r.error || r.exitCode !== 0 ? { failed: true } : {})
    this.heard(m.agent, r.model)
    this.save()
  }

  health(): Health[] {
    const mail = this.fresh(), now = Date.now()
    return this.team().map(([agent, about]) => {
      const seen = this.seen.get(agent), mine = mail.filter((m) => m.agent === agent), open = mine.find((m) => m.pulledAt && !m.replied)
      return { agent, about, lastSeen: seen?.lastSeen, model: seen?.model,
        online: Boolean(open || (seen && now - seen.lastSeen < GONE_MS)),
        queued: mine.filter((m) => !m.pulledAt && !m.replied).length,
        working: open && { channel: open.channel, thread: open.thread, since: open.pulledAt!, lastStep: open.steppedAt },
        replied: mine.filter((m) => m.replied).length, failed: mine.filter((m) => m.failed).length }
    })
  }

  // The agent's next mail, waiting up to waitMs for one.
  async pull(agent: string, waitMs: number, signal: AbortSignal, about?: string): Promise<Mail | undefined> {
    const end = Date.now() + waitMs, seen = this.heard(agent)
    if (about !== undefined) seen.about = about
    try {
      for (;;) {
        const next = this.fresh().find((m) => m.agent === agent && !m.replied)
        if (next || signal.aborted || Date.now() >= end) return next
        await new Promise<void>((resolve) => {
          const wake = () => { clearTimeout(timer); this.waiting.delete(wake); signal.removeEventListener('abort', wake); resolve() }
          const timer = setTimeout(wake, end - Date.now())
          this.waiting.add(wake)
          signal.addEventListener('abort', wake, { once: true })
        })
      }
    } finally {
      this.heard(agent)
    }
  }

  private heard(agent: string, model?: string): Seen {
    const seen = this.seen.get(agent) ?? { about: '', lastSeen: 0 }
    this.seen.set(agent, seen)
    seen.lastSeen = Date.now()
    if (model) seen.model = model
    return seen
  }

  private in(w: Where): Mail[] { return this.fresh().filter((m) => m.channel === w.channel && m.thread === w.thread) }

  private fresh(): Mail[] {
    const since = Date.now() - KEEP_MS
    return this.mail = this.mail.filter((m) => m.createdAt > since)
  }

  private save() {
    ensureDir(home())
    ensureDir(folder())
    writeFileAtomic(mailFile(), JSON.stringify(this.fresh()))
  }
}

// How a Slack request finds its mailbox: the agent whose name it starts with, the one its thread is with, or the only
// one there is; what was only overheard, in a thread the bot is in, never goes to the only one. A request that finds
// none is answered with the names. An agent's reply hands the next part of the work on, in the same thread, to each
// agent named at the start of one of its lines.
export class Mailroom {
  constructor(readonly boxes: Mailboxes, private room: Room, private log: (line: string) => void) {}

  async take(r: Request, at: Where): Promise<void> {
    if (!r.overheard && /^agents\??$/i.test(r.text.trim())) return void await r.say(this.roster())
    const agents = this.boxes.agents(), named = addressed(r.text, agents)
    const agent = named?.agent ?? this.boxes.holder(at) ?? (r.overheard || agents.length !== 1 ? undefined : agents[0])
    const text = named?.text ?? r.text
    if (!agent || !text.trim()) {
      await r.say(agents.length ? `Start with the name of the agent it is for: ${agents.map((a) => `\`${a}\``).join(', ')}.`
        : NO_AGENT)
      return
    }
    this.boxes.put({ agent, ...at, text: message(this.brief(agent), text, r.from, await before(r, this.log)) })
  }

  private roster(): string {
    const all = this.boxes.health()
    return all.length ? all.map((h) => `\`${h.agent}\` ${healthNote(h)}${h.about ? ` · ${h.about}` : ''}`).join('\n')
      : NO_AGENT
  }

  // The thread a hand-off is sent with is read as it was before the reply was posted, at repliedAt, and the reply is
  // added to it: Slack may not give a message just posted yet.
  async handOff(m: Mail, reply: string, repliedAt: number): Promise<void> {
    const agents = this.boxes.agents()
    const asks = reply.split('\n').flatMap((line) => line.startsWith('@') ? addressed(line, agents) ?? [] : [])
      .filter((h) => h.agent !== m.agent && h.text)
    if (!asks.length) return
    const at = { channel: m.channel, thread: m.thread }
    if (this.boxes.handOffs(at) + asks.length > MAX_HANDOFFS) {
      await this.room.say(at, `That is ${MAX_HANDOFFS} hand-offs since anyone here asked; say who goes on.`)
      return
    }
    const said = [...await before({ before: () => this.room.said(at, repliedAt) }, this.log), { from: m.agent, text: reply }]
    for (const h of asks) this.boxes.put({ agent: h.agent, ...at, by: m.agent, text: message(this.brief(h.agent), h.text, m.agent, said) })
  }

  // What an agent on a team is told before each request: who else is on it, and how to hand work to them.
  private brief(agent: string): string {
    const team = this.boxes.team()
    if (team.length < 2) return ''
    return `You are ${agent}, one of a team of agents working with people in a Slack thread, where your reply is posted. ` +
      `The agents:\n${team.map(([a, about]) => `- ${a}${a === agent ? ' (you)' : ''}${about ? `: ${about}` : ''}`).join('\n')}\n` +
      'To hand the next part of the work to one of them, end your reply with a line that starts with @ and its name, then ' +
      'what you ask of it, as in "@qa check the signup flow": one line for each agent you hand to. When nobody on the team ' +
      'has a next step, say so and hand nothing on.\n\n'
  }
}

// An agent's health in a few words, telling one at work from one stuck: how long it has worked on its mail, and when it
// last showed a step.
export function healthNote(h: Health, now = Date.now()): string {
  if (h.working) return `working ${duration(now - h.working.since)}, ${h.working.lastStep ? `last step ${duration(now - h.working.lastStep)} ago` : 'no step yet'}`
  if (h.online) return 'online, idle'
  return h.lastSeen ? `offline for ${duration(now - h.lastSeen)}` : 'offline'
}

function addressed(text: string, agents: string[]): { agent: string; text: string } | undefined {
  const m = /^@?([a-z0-9-]+)[:,]?(?:\s+([\s\S]*))?$/i.exec(text.trim())
  const agent = m?.[1].toLowerCase()
  return m && agent && agents.includes(agent) ? { agent, text: (m[2] ?? '').trim() } : undefined
}

// The two calls an agent makes, under its name: GET /pull?agent=<name>&wait=<s> answers its next mail as a message, or
// 204 when none came in the wait; POST /reply with { agent, in_reply_to, ...reply } posts the reply in the mail's
// thread, once, and hands on what it asks of other agents. POST /progress with { agent, in_reply_to, lines } shows the
// latest step under the thread. A pull may say what the agent does, with &about=<text>.
export function mailServer(room: Mailroom, post: Postman, log: (line: string) => void): Server {
  const boxes = room.boxes
  return createServer((req, res) => void route(req, res).catch((err: unknown) => {
    log(`An agent's call failed: ${(err as Error).message}`)
    send(res, 500, { error: 'the bot could not do that' })
  }))

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://bot')
    if (req.method === 'GET' && url.pathname === '/pull') {
      const agent = url.searchParams.get('agent') ?? ''
      if (!NAME_RE.test(agent)) return send(res, 400, { error: 'name the agent: /pull?agent=<name>' })
      const gone = new AbortController()
      res.on('close', () => gone.abort())
      const m = await boxes.pull(agent, Math.min(Number(url.searchParams.get('wait')) || 0, MAX_WAIT_S) * 1000, gone.signal,
        url.searchParams.get('about')?.slice(0, ABOUT_CHARS))
      if (!m) return send(res, 204)
      if (!m.pulledAt) {
        boxes.pulled(m)
        void post.pulled(m).catch((err: unknown) => log(`What ${agent} is on was not shown: ${(err as Error).message}`))
      }
      return send(res, 200, { id: m.id, text: m.text, status: 'queued', createdAt: m.createdAt } satisfies Message)
    }
    if (req.method === 'GET' && url.pathname === '/agents') return send(res, 200, boxes.health())
    if (req.method !== 'POST' || !['/reply', '/progress'].includes(url.pathname)) return send(res, 404, { error: 'not found' })
    const body = await json(req) ?? {}
    const m = typeof body.agent === 'string' && typeof body.in_reply_to === 'string' ? boxes.find(body.agent, body.in_reply_to) : undefined
    if (!m) return send(res, 404, { error: 'no such mail' })
    if (url.pathname === '/progress') {
      if (!isProgress(body.lines) || m.replied) return send(res, 204)
      boxes.stepped(m)
      await post.stepped(m, body.lines.at(-1)!).catch((err: unknown) => log(`A step was not shown: ${(err as Error).message}`))
      return send(res, 204)
    }
    if (typeof body.reply !== 'string') return send(res, 400, { error: 'invalid reply' })
    // Marked once Slack has it: a reply that could not be posted is retried by the agent, and one posted is not again.
    if (!m.replied) {
      const r = body as unknown as ReplyBody, repliedAt = Date.now()
      await post.replied(m, r)
      boxes.answered(m, r)
      send(res, 204)
      if (!r.error && r.exitCode === 0) await room.handOff(m, r.reply, repliedAt).catch((err: unknown) => log(`A hand-off failed: ${(err as Error).message}`))
    }
    send(res, 204)
  }
}

async function json(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  let text = ''
  for await (const chunk of req) {
    text += chunk
    if (text.length > MAX_BODY_BYTES) return undefined
  }
  try { return JSON.parse(text) as Record<string, unknown> } catch { return undefined }
}

function send(res: ServerResponse, status: number, body?: unknown) {
  if (res.headersSent) return
  res.writeHead(status, body === undefined ? {} : { 'Content-Type': 'application/json' }).end(body === undefined ? undefined : JSON.stringify(body))
}
