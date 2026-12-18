import { mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import type { Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseEvent, toolLine } from '../adapters/progress.js'
import { ensureDir, readJson } from '../state/files.js'
import type { Bridge, Delivery, Edges, Listener } from './bridge.js'
import type { FIELDS } from './followup.js'
import { STOPPED, type Signal, type Texts } from './session.js'

export const CURSOR: Texts = {
  name: 'Cursor',
  starting: "Cursor is starting; if this stays, it did not load volo's hooks (see its terminal)",
  noChannel: 'Cursor takes messages once a turn has run in its terminal',
  channelStopped: 'Cursor takes messages again once a turn has run in its terminal',
  waiting: 'not started yet: Cursor holds a message among its follow-ups until the turn in its terminal ends',
}

type Event = Partial<Record<(typeof FIELDS)[number], unknown>>

const KNOWN = 100
const REPLY_TRIES = 20
// Esc gives a turn two stops, aborted then error, from two hook processes that may reach volo in either order.
const ABORTED_MS = 300
const text = (v: unknown) => typeof v === 'string' ? v : ''
const release = (hook: Socket, followup?: string) => { hook.end(`${JSON.stringify({ followup })}\n`) }
// A thought's id is its turn's, with a number of its own after it.
const turnOf = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec(id)?.[0] ?? id

// A Cursor session as the session machine needs it, from Cursor's hooks. Cursor starts a turn with what a stop hook
// returns, so a message goes in through a stop hook kept waiting while the session is idle, and none before a turn has
// run in the terminal. None waits while Cursor has a prompt queued in its terminal or a message to start next, since a
// waiting hook can hold that back, nor after Esc, since Cursor then runs no follow-up until a turn runs in the terminal.
export class Cursor implements Edges {
  private chain = Promise.resolve()
  private waiting?: Socket
  private turn?: string
  private sent?: Delivery
  private queued: Array<{ turn: string; text: string }> = []
  private ended: string[] = []
  private replies = new Map<string, string>()
  private aborted = new Set<string>()
  private conversation?: string

  constructor(private bridge: Bridge) {
    bridge.takeHooks((hook, from) => {
      const e = hook as Event, turn = turnOf(text(e.generation_id))
      // A turn's text comes before or after its stop, and the stop after Esc before or after the other: a stop waits.
      if (e.hook_event_name === 'afterAgentResponse' && turn) this.replies.set(turn, text(e.text))
      if (e.hook_event_name === 'stop' && e.status === 'aborted' && turn) this.aborted.add(turn)
      this.chain = this.chain.then(() => this.take(e, turn, from)).catch(() => {})
    })
  }

  listen(on: Listener) {
    this.bridge.listen(on)
  }

  deliver(d: Delivery): boolean {
    const hook = this.waiting
    if (!hook) return false
    this.waiting = undefined
    this.sent = d
    release(hook, d.text)
    return true
  }

  verdict(): boolean {
    return false
  }

  private signal(s: Signal) {
    this.bridge.tell((on) => on.signal(s))
  }

  private channel(on: boolean) {
    this.bridge.tell((l) => l.channel(on))
  }

  private async take(e: Event, turn: string, from: Socket) {
    const conversation = text(e.conversation_id)
    // /new starts another chat in the session, and its first hook is the first to say so.
    if (e.hook_event_name !== 'sessionEnd' && conversation && this.conversation && conversation !== this.conversation) {
      this.conversation = conversation
      this.signal({ type: 'start', fresh: true })
    }
    switch (e.hook_event_name) {
      case 'sessionStart': {
        this.conversation = conversation
        const cwd = Array.isArray(e.workspace_roots) ? text(e.workspace_roots[0]) : '', model = text(e.model)
        return this.signal({ type: 'start', fresh: true, ...cwd && { cwd }, ...model && model !== 'default' && { model } })
      }
      case 'beforeSubmitPrompt':
        this.letGo()
        if (this.turn) return void this.queued.push({ turn, text: text(e.prompt) })
        // Typed while the session is idle: whatever Cursor was to start next it dropped, or this would be queued.
        this.queued = []
        this.sent = undefined
        return this.begin(turn, text(e.prompt))
      case 'preToolUse':
        this.started(turn)
        return this.signal({ type: 'tool', turn, line: toolLine(e.tool_name, e.tool_input) })
      case 'afterAgentThought':
      case 'afterAgentResponse': return this.started(turn)
      case 'stop': return this.stop(e, turn, from)
      case 'sessionEnd':
        this.letGo()
        return this.signal({ type: 'end' })
    }
  }

  private begin(turn: string, said: string, message?: string) {
    this.turn = turn
    this.signal({ type: 'prompt', turn, text: said, ...message && { message } })
  }

  // The first hook of a turn nobody typed: the queued prompt's, the message's volo handed Cursor, or one Cursor started
  // by itself, as your own stop hook can make it do.
  private started(turn: string) {
    if (!turn || turn === this.turn || this.ended.includes(turn)) return
    const queued = this.queued.findIndex((p) => p.turn === turn)
    if (queued >= 0) return this.begin(turn, this.queued.splice(queued, 1)[0].text)
    const m = this.sent
    this.sent = undefined
    this.begin(turn, m?.text ?? '', m?.id)
  }

  private async stop(e: Event, turn: string, hook: Socket) {
    if (!turn || this.ended.includes(turn)) {
      this.aborted.delete(turn)
      return release(hook)
    }
    this.started(turn)
    this.ended.push(turn)
    if (this.ended.length > KNOWN) this.ended.shift()
    if (e.status === 'error') await sleep(ABORTED_MS)
    const aborted = this.aborted.delete(turn)
    const end = aborted ? { error: STOPPED } : e.status === 'error' ? { error: 'the turn failed' }
      : { reply: await this.reply(turn, text(e.transcript_path)) }
    this.replies.delete(turn)
    if (this.turn === turn) this.turn = undefined
    // The turn is done before the hook is offered, so a message offered it is not taken for one sent during the turn.
    this.signal({ type: 'done', turn, ...end })
    if (aborted) {
      release(hook)
      this.channel(false)
    } else if (this.queued.length || this.sent) release(hook)
    else this.wait(hook)
  }

  // The hook waits for a message; one that ends unless volo let it go, at its timeout say, leaves none waiting.
  private wait(hook: Socket) {
    this.letGo()
    if (hook.destroyed) return this.channel(false)
    this.waiting = hook
    hook.once('close', () => {
      if (this.waiting !== hook) return
      this.waiting = undefined
      this.channel(false)
    })
    this.channel(true)
  }

  private letGo() {
    const hook = this.waiting
    this.waiting = undefined
    if (hook) release(hook)
  }

  private async reply(turn: string, transcript: string): Promise<string> {
    for (let tries = 1; ; tries++) {
      const said = this.replies.get(turn), answer = said !== undefined && transcript ? answerIn(transcript, said) : said
      if (answer !== undefined || tries === REPLY_TRIES) return answer ?? said ?? ''
      await sleep(100)
    }
  }
}

type Line = { role?: unknown; message?: { content?: unknown } }

// The answer after the last tool call of the transcript's last turn, when that turn's text is said: Cursor's response
// hook gives the text of every message of a turn, run together.
export function answerIn(transcript: string, said: string): string | undefined {
  let lines: Line[]
  try { lines = readFileSync(transcript, 'utf8').trim().split('\n').map((l) => parseEvent(l) ?? {}) } catch { return undefined }
  let all = '', answer: string[] = []
  for (const l of lines.slice(lines.findLastIndex((l) => l.role === 'user') + 1)) {
    if (l.role !== 'assistant' || !Array.isArray(l.message?.content)) continue
    for (const c of l.message.content as Array<{ type?: unknown; text?: unknown }>) {
      if (c?.type === 'tool_use') answer = []
      else if (c?.type === 'text' && typeof c.text === 'string') {
        all += c.text
        answer.push(c.text)
      }
    }
  }
  return all.trim() === said.trim() ? answer.join('\n\n').trim() : undefined
}

const EVENTS = ['sessionStart', 'sessionEnd', 'beforeSubmitPrompt', 'preToolUse', 'afterAgentThought', 'afterAgentResponse', 'stop']
// A week, in seconds: a stop hook waits that long for a message, then Cursor ends it. Every other hook ends once volo has
// its line, and gives up on volo after 5 s, within Cursor's limit for it.
const WAIT_S = 7 * 24 * 3600
const TELL_S = 10

// The plugin volo cursor loads with --plugin-dir, in dir: command is each event's hook.
export function plugin(dir: string, command: string) {
  ensureDir(dir)
  mkdirSync(join(dir, '.cursor-plugin'), { recursive: true })
  mkdirSync(join(dir, 'hooks'), { recursive: true })
  writeFileSync(join(dir, '.cursor-plugin', 'plugin.json'), JSON.stringify({ name: 'volo' }))
  writeFileSync(join(dir, 'hooks', 'hooks.json'), JSON.stringify({ version: 1, hooks: Object.fromEntries(EVENTS.map((e) =>
    [e, [e === 'stop' ? { command, timeout: WAIT_S, loop_limit: null } : { command, timeout: TELL_S }]])) }))
}

// Cursor runs a plugin's hook for these only when a hooks file of its own, the user's or the project's, has a command for
// the event: the events it asks its server about leave the plugin's out. volo adds a do-nothing one to the project's.
const NEEDED = ['beforeSubmitPrompt', 'preToolUse', 'afterAgentThought', 'afterAgentResponse', 'stop']
const MINE = { command: 'true', volo: true }
type HooksFile = { hooks?: Record<string, unknown>; [key: string]: unknown }

const hooksFile = (cwd: string) => join(cwd, '.cursor', 'hooks.json')
const mine = (h: unknown) => (h as { volo?: unknown } | null)?.volo === true
const listed = (hooks: Record<string, unknown>, e: string) => Array.isArray(hooks[e]) ? hooks[e] as unknown[] : []

function readHooks(file: string): HooksFile | undefined {
  const f = readJson<unknown>(file)
  if (f !== undefined && (!f || typeof f !== 'object' || Array.isArray(f))) throw new Error(`${file} is not a JSON object`)
  return f as HooksFile | undefined
}

const writeHooks = (file: string, f: HooksFile) => writeFileSync(file, `${JSON.stringify(f, null, 2)}\n`)

// Says whether it changed the file.
export function addHooks(cwd: string): boolean {
  const file = hooksFile(cwd), f = readHooks(file) ?? { version: 1 }, hooks = { ...f.hooks }
  const missing = NEEDED.filter((e) => !listed(hooks, e).some(mine))
  if (!missing.length) return false
  for (const e of missing) hooks[e] = [...listed(hooks, e), MINE]
  mkdirSync(dirname(file), { recursive: true })
  writeHooks(file, { ...f, hooks })
  return true
}

// Whether the project's hooks file has volo's entries.
export function hooksIn(cwd: string): boolean {
  try {
    const hooks = readHooks(hooksFile(cwd))?.hooks
    return Boolean(hooks && Object.keys(hooks).some((e) => listed(hooks, e).some(mine)))
  } catch { return false }
}

// A file left with nothing goes, and its folder once empty.
export function dropHooks(cwd: string) {
  if (!hooksIn(cwd)) return
  const file = hooksFile(cwd), f = readHooks(file)!, hooks = f.hooks!
  const kept = Object.entries(hooks).map(([e, list]) => [e, Array.isArray(list) ? list.filter((h) => !mine(h)) : list] as const)
    .filter(([, list]) => !Array.isArray(list) || list.length)
  if (kept.length || Object.keys(f).some((k) => k !== 'version' && k !== 'hooks')) return writeHooks(file, { ...f, hooks: Object.fromEntries(kept) })
  rmSync(file)
  try { rmdirSync(dirname(file)) } catch { /* not empty */ }
}
