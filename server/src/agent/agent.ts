import { DurableObject } from 'cloudflare:workers'
import { MAX_QUEUED, MAX_TEXT_BYTES, ONLINE_MS, PROGRESS_BYTES, PROGRESS_LINE_CHARS, RETENTION_MS, SENDS_PER_MINUTE, utf8Bytes }
  from '../../../protocol/limits'
import type { AgentStatus, Ask, CopyBody, FileInfo, Harness, LinkName, Message, ReplyBody, Running } from '../../../protocol/types'
import { REPLACED, SUBPROTOCOL } from '../../../protocol/socket'
import { extension, type Counted, type Counts } from '../extension'
import { directory, room, type Env } from '../http/context'
import { since as sinceOf } from '../http/request'
import { fileResponse, refuse, withoutStderr } from '../http/respond'
import { GONE, type FeedFrame } from '../pages/live'
import { pushOn } from '../push'
import { sha256Hex } from '../secrets'
import { Credentials, issue, type Credential, type Issued } from './credentials'
import { LongPolls } from './polls'
import { parseFrame, socketToken, Sockets, type Viewer } from './sockets'
import { Store, type Settled } from './store'
import type { Ended } from '../room'

const DAY_MS = 86400_000, WINDOW_MS = 60_000
// A room turn's text is the room's posts, which the room shows.
const shown = (m: Message) => withoutStderr(m.room ? { ...m, text: '' } : m)

// The files a message is sent with, and the id it is queued under, which their stored bytes already have.
export type Upload = { id: string; files: FileInfo[] }
// Where a message was sent from: the chat, an agent's page, or a CLI with the owner's login (volo send).
export type Source = 'chat' | 'page' | 'cli'
// How a turn ended: done, or how it failed.
export type Outcome = 'done' | 'exit' | 'error' | 'restarted' | 'undelivered'
type Refused = { ok: false; status: 404 | 413 | 429; error: string; retryAfter?: number }
// What a file sent with a message is counted as, by its type: never its name or contents.
const fileKind = (type: string) => type.startsWith('image/') ? 'image' : type.startsWith('text/') ? 'text' : 'other'
// What hands the agent's messages to whatever runs them: its worker's socket, or what an extension puts in its place,
// which takes a step at each of the agent's alarms and gets a Port to answer through.
export type Link = { lastHeard(): number | null; note(): string | undefined; deliver(): void; verdict(id: string, allow: boolean): boolean
  step?(): Promise<void> }
export type Port = {
  prepare(m: Message): Promise<Message | null>; progress(mid: string, lines: string[]): void; ask(asks: Ask[]): void
  reply(mid: string, text: string): Promise<unknown>; wake(at: number): void
}

// One agent: its credentials, what its worker reported, and its messages, with the rules for queueing and finishing them.
export class Agent extends DurableObject<Env> {
  private store: Store
  private credentials: Credentials
  private polls: LongPolls
  private sockets: Sockets
  private worker: Link
  private pushing = false

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.store = new Store(ctx.storage.sql, () => this.changed())
    this.credentials = new Credentials(this.store)
    this.polls = new LongPolls(this.store)
    this.sockets = new Sockets(ctx, () => this.store.claimOldestQueued(), (viewer, rev) => this.frame(viewer, rev), (m) => this.prepare(m))
    this.worker = extension().worker?.(env, this.store, {
      prepare: (m) => this.prepare(m), progress: (mid, lines) => this.appendProgress(mid, lines), ask: (asks) => this.asked(asks),
      reply: (mid, reply) => this.reply(mid, { exitCode: 0, reply, stderr: '' }), wake: (at) => void ctx.storage.setAlarm(at),
    }) ?? this.sockets
  }

  private failRunning(error: 'agent restarted' | 'not delivered') {
    for (const turn of this.store.failRunning(error)) this.settled(turn, error === 'agent restarted' ? 'restarted' : 'undelivered')
  }

  private settled({ message: m, waitMs }: Settled, outcome: Outcome) {
    this.polls.settled(m)
    if (m.room) {
      const ended: Ended = { reply: m.reply ?? '', ...(m.status === 'failed' && { failed: m.error ?? 'failed' }) }
      this.ctx.waitUntil(this.room(m.room).done(this.store.meta('id')!, m.id, ended))
    } else if (!m.origin) {
      // A copy was sent on the agent's other server, which tells its own devices, or typed in its terminal, where its
      // reader is; a room's turns are told to no one.
      this.tell({ message: m.id, failed: m.status === 'failed' })
    }
    this.record(m.origin ? 'copy' : 'turn', { kind: outcome, ms: m.finishedAt! - m.createdAt, waitMs, lines: m.progressCount ?? 0, origin: m.origin })
  }

  private record(type: Counted, counts: Counts) {
    extension().record?.(this.env, this.store.meta('account'), type, { harness: this.store.meta('harness'), version: this.store.meta('version'), ...counts })
  }

  async register(i: Running & { id: string; address: string }, account = ''):
    Promise<{ created: boolean; linkKey?: string; agentToken: string } | { conflict: true }> {
    const [agent, link] = await Promise.all([issue(account), issue(account)])
    const storedAddress = this.store.meta('address')
    if (storedAddress !== undefined && storedAddress !== i.address) return { conflict: true }
    if (storedAddress !== undefined) {
      this.restart(i, agent, 'register')
      return { created: false, agentToken: agent.secret }
    }
    this.store.clear()
    this.store.setMeta('id', i.id)
    this.store.setMeta('address', i.address)
    if (account) this.store.setMeta('account', account)
    this.credentials.save('link', link)
    this.restart(i, agent, 'new')
    await this.ctx.storage.setAlarm(Date.now() + DAY_MS)
    return { created: true, linkKey: link.secret, agentToken: agent.secret }
  }

  async boot(current: string, i: Running):
    Promise<{ address: string; id: string; agentToken: string } | null> {
    const [presented, agent] = await Promise.all([sha256Hex(current), issue(this.store.meta('account'))])
    if (!this.credentials.holds('agent', presented)) return null
    this.restart(i, agent, 'boot')
    return { address: this.store.meta('address')!, id: this.store.meta('id')!, agentToken: agent.secret }
  }

  private describe(i: Running) {
    this.store.setMeta('harness', i.harness)
    for (const [key, value] of [['cwd', i.cwd], ['links', i.links && JSON.stringify(i.links)], ['version', i.version],
      ['rooms', i.rooms ? '1' : undefined], ['live', i.live ? '1' : undefined], ['sandbox', i.sandbox], ['about', i.about]] as const) {
      if (value === undefined) this.store.deleteMeta(key)
      else this.store.setMeta(key, value)
    }
  }

  // The turns the old worker leaves are recorded with its harness and version, before the new worker's replace them.
  private restart(i: Running, agent: Issued, kind: 'new' | 'register' | 'boot') {
    this.failRunning('agent restarted')
    this.describe(i)
    this.store.deleteMeta('model')
    this.store.deleteMeta('workdir')
    this.store.setMeta('startedAt', Date.now())
    this.record('boot', { kind })
    this.credentials.save('agent', agent)
    this.sockets.close('worker', REPLACED, 'replaced')
  }

  async accepts(kind: Credential, secret: string): Promise<boolean> {
    return this.credentials.holds(kind, await sha256Hex(secret))
  }

  async rotate(): Promise<{ linkKey: string } | null> {
    const link = await issue(this.store.meta('account'))
    if (this.store.meta('address') === undefined) return null
    this.credentials.save('link', link)
    this.sockets.close('page', GONE, 'link replaced')
    return { linkKey: link.secret }
  }

  async destroy(): Promise<void> {
    this.sockets.close('worker', REPLACED, 'replaced')
    this.polls.endMessageWaits()
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
    this.store.createSchema()
    this.sockets.close('page', GONE, 'removed')
    this.sockets.close('chat', GONE, 'removed')
  }

  // Watchers are pushed once per call, however many rows it writes.
  private changed() {
    if (this.pushing) return
    this.pushing = true
    queueMicrotask(() => {
      this.pushing = false
      this.sockets.changed()
    })
  }

  status(): AgentStatus | null {
    const id = this.store.meta('id')
    if (id === undefined) return null
    const cwd = this.store.meta('cwd'), links = this.store.meta('links'), startedAt = this.store.meta('startedAt'), model = this.store.meta('model')
    const workdir = this.store.meta('workdir'), sandbox = this.store.meta('sandbox'), about = this.store.meta('about')
    const heard = this.worker.lastHeard() ?? 0
    const seen = Math.max(Number(this.store.meta('lastSeen') ?? 0), heard) || null
    const note = this.worker.note(), asks = this.asks()
    return {
      id, address: this.store.meta('address')!, harness: this.store.meta('harness') as Harness,
      // A worker is there while it keeps pinging its socket, and takes messages unless its note says why not.
      online: Date.now() - heard < ONLINE_MS && note === undefined, lastSeen: seen, queued: this.store.queuedCount(),
      ...(cwd !== undefined && { cwd }),
      ...(links !== undefined && { links: JSON.parse(links) as LinkName[] }),
      ...(startedAt !== undefined && { startedAt: Number(startedAt) }),
      ...(model !== undefined && { model }),
      ...(workdir !== undefined && { workdir }),
      ...(sandbox !== undefined && { sandbox }),
      ...(about !== undefined && { about }),
      ...(this.store.meta('rooms') !== undefined && { rooms: true }),
      ...(this.store.meta('live') !== undefined && { live: true }),
      ...(note !== undefined && { note }),
      ...(asks.length > 0 && { asks }),
    }
  }

  // Tells the owner's devices, where the server can.
  private tell(what: { message: string; failed: boolean } | { ask: string }) {
    if (!pushOn(this.env)) return
    const note = { agent: this.store.meta('id')!, address: this.store.meta('address')!, ...what }
    this.ctx.waitUntil(directory(this.env, this.store.meta('account') ?? '').notify(note))
  }

  // The permission prompts the worker's session waits on, as it said last on its socket. They are kept in storage, as
  // a socket's attachment is too small for them, and belong to the socket all the same: none show while no worker
  // socket is open, and a new one starts without them.
  private asks(): Ask[] {
    const json = this.worker.lastHeard() === null ? undefined : this.store.meta('asks')
    return json ? JSON.parse(json) as Ask[] : []
  }

  // Says whether they changed.
  private setAsks(asks: Ask[]): boolean {
    const json = asks.length ? JSON.stringify(asks) : undefined
    if (json === this.store.meta('asks')) return false
    if (json) this.store.setMeta('asks', json)
    else this.store.deleteMeta('asks')
    this.sockets.changed(['chat'])
    return true
  }

  // The owner is told of a prompt once, however often the worker's sockets say it again.
  private asked(asks: Ask[]) {
    const was = this.asks()
    if (!this.setAsks(asks)) return
    const fresh = asks.filter((a) => !was.some((w) => w.id === a.id)).at(-1)
    if (!fresh || fresh.id === this.store.meta('asked')) return
    this.store.setMeta('asked', fresh.id)
    this.tell({ ask: fresh.id })
  }

  // The owner's verdict on a prompt the worker's session waits on, handed to the worker, which no longer shows it.
  async decide(id: string, allow: boolean): Promise<boolean> {
    const asks = this.asks()
    if (!asks.some((a) => a.id === id) || !this.worker.verdict(id, allow)) return false
    this.setAsks(asks.filter((a) => a.id !== id))
    return true
  }

  private room(name: string) {
    return room(this.env, this.store.meta('account') ?? '', name)
  }

  // The room hands this agent a turn: one waits at most, since the turn's text is joined when the worker takes it.
  async nudge(name: string): Promise<{ queued: boolean; online: boolean; busy: boolean }> {
    const status = this.status()
    if (!status) return { queued: false, online: false, busy: false }
    const queued = !this.store.awaitsRoomTurn(name)
    if (queued) {
      this.store.addRoomTurn(crypto.randomUUID(), name, Date.now())
      this.worker.deliver()
    }
    // A free worker has claimed the turn by now; one still queued waits behind a message of the agent's own.
    return { queued, online: status.online, busy: status.online && this.store.awaitsRoomTurn(name) }
  }

  // Taken out of a room: its waiting turn goes, and the next message it gets says so.
  async left(name: string): Promise<void> {
    if (this.store.meta('address') === undefined) return
    this.store.dropRoomTurns(name)
    this.store.setMeta('left', name)
  }

  // Whether its worker is there and running this message, or waiting to take a turn of this room.
  async runs(mid: string): Promise<boolean> {
    return !!this.status()?.online && this.store.find(mid)?.status === 'running'
  }

  async awaits(name: string): Promise<boolean> {
    return !!this.status()?.online && this.store.awaitsRoomTurn(name)
  }

  // A claimed message as the worker gets it. A room turn gets its text now; one with nothing new is dropped.
  private async prepare(claimed: Message): Promise<Message | null> {
    let m = claimed
    if (m.room) {
      // A worker started again may run a new session (volo up --new, or one it continues) that never saw the room's
      // rules, so its first room turn tells the room to hand them again.
      const started = this.store.meta('startedAt')!
      const text = await this.room(m.room).take(this.store.meta('id')!, m.id, this.store.meta('roomStart') !== started)
      this.store.setMeta('roomStart', started)
      if (text === null) { this.store.drop(m.id); return null }
      m = this.store.setText(m.id, text)
    }
    const left = this.store.meta('left')
    if (left === undefined) return m
    this.store.deleteMeta('left')
    return { ...m, text: `[You left room ${left} and work on your own again: answer each message you get. The room's rules, such as pass, ` +
      `no longer apply.]\n${m.text}` }
  }

  // Files come first, under the id the message will have: the worker may take the message as soon as it is queued.
  async putFile(mid: string, n: number, bytes: ArrayBuffer): Promise<void> {
    if (this.store.meta('address') !== undefined) this.store.putFile(mid, n, bytes)
  }

  async file(mid: string, n: number): Promise<Response> {
    return fileResponse(this.store.file(mid, n))
  }

  async enqueue(text: string, from: Source, upload?: Upload): Promise<{ ok: true; message: Message } | Refused> {
    const refused = this.refusal(text)
    if (refused) {
      if (upload) this.store.dropFiles(upload.id)
      return refused
    }
    const now = Date.now()
    this.store.setMeta('sends', JSON.stringify([...this.recentSends(now), now]))
    const id = upload?.id ?? crypto.randomUUID()
    this.store.addQueued(id, text, now, upload?.files)
    this.record('message', { kind: from })
    for (const f of upload?.files ?? []) this.record('file', { kind: fileKind(f.type), bytes: f.size })
    this.worker.deliver()
    return { ok: true, message: this.store.find(id)! }
  }

  private recentSends(now: number): number[] {
    return (JSON.parse(this.store.meta('sends') ?? '[]') as number[]).filter((t) => t > now - WINDOW_MS)
  }

  private refusal(text: string): Refused | null {
    if (this.store.meta('address') === undefined) return { ok: false, status: 404, error: 'not found' }
    if (utf8Bytes(text) > MAX_TEXT_BYTES) return { ok: false, status: 413, error: 'message too large' }
    if (this.store.queuedCount() >= MAX_QUEUED) return { ok: false, status: 429, error: 'inbox full' }
    const now = Date.now(), sends = this.recentSends(now)
    if (sends.length >= SENDS_PER_MINUTE) {
      return { ok: false, status: 429, error: 'rate limited', retryAfter: Math.ceil((sends[0] + WINDOW_MS - now) / 1000) }
    }
    return null
  }

  async getMessage(mid: string, waitMs: number, since?: number): Promise<Message | null> {
    const m = this.store.find(mid)
    if (!m || m.status === 'done' || m.status === 'failed' || waitMs <= 0) return m
    if (since !== undefined && (m.progressCount ?? 0) > since) return m
    return this.polls.waitForMessage(mid, waitMs, since)
  }

  // What a watching page or chat is pushed: what changed since the revision it saw. A page is sent nothing when
  // nothing changed, and of the status only the harness and model; a chat is always sent the agent's status.
  private frame(viewer: Viewer, rev: number | null): FeedFrame | null {
    if (viewer === 'page') {
      const feed = this.store.feedAfter(rev)
      return rev === null || feed.messages.length ? { type: 'feed', rev: feed.rev, messages: feed.messages.map(shown),
        agent: { harness: this.store.meta('harness') as Harness, model: this.store.meta('model') } } : null
    }
    const status = this.status(), feed = this.store.feedAfter(rev)
    return status && { type: 'feed', rev: feed.rev, messages: feed.messages.map(shown), status }
  }

  private appendProgress(mid: string, lines: string[]) {
    const current = this.store.find(mid)
    if (current?.status !== 'running') return
    const kept = [...(current.progress ?? []), ...lines.map((l) => l.replace(/[\r\n]+/g, ' ').slice(0, PROGRESS_LINE_CHARS))]
    let bytes = utf8Bytes(kept.join('\n'))
    while (kept.length > 1 && bytes > PROGRESS_BYTES) bytes -= utf8Bytes(kept.shift()!) + 1
    this.polls.progressed(this.store.setProgress(mid, kept, lines.length))
  }

  // The WebSockets of the worker (opened with its agent token), of the agent's page (opened with its link
  // key) and of the chat (whose session the route has checked).
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response(null, { status: 426 })
    const url = new URL(request.url), [area, , key] = url.pathname.split('/').filter(Boolean)
    const since = sinceOf(url) || null
    if (area === 'd') return this.status() ? this.sockets.watch('chat', since) : refuse(GONE, 'not found')
    if (area === 'a') return key && await this.accepts('link', key) ? this.sockets.watch('page', since) : refuse(GONE, 'not found')
    const token = socketToken(request)
    if (!token || !(await this.accepts('agent', token))) return refuse(REPLACED, 'replaced', SUBPROTOCOL)
    const accepted = this.sockets.acceptWorker()
    if (!this.setAsks([])) this.sockets.changed(['chat'])
    return accepted
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (!this.sockets.isWorker(ws)) return
    const frame = parseFrame(data)
    if (frame?.type === 'progress') this.appendProgress(frame.mid, frame.lines)
    if (frame?.type === 'note' && this.sockets.noted(ws, frame.text)) this.changed()
    if (frame?.type === 'asks') this.asked(frame.asks)
    if (frame?.type !== 'ready') return
    // The worker is ready only while it holds no message from here, so a running one went into a connection that died.
    this.failRunning('not delivered')
    this.sockets.ready(ws)
  }

  // The time the worker's socket closed is when it went offline.
  async webSocketClose(ws: WebSocket): Promise<void> {
    if (!this.sockets.isWorker(ws)) return
    if (this.store.meta('address') !== undefined) this.store.setMeta('lastSeen', Date.now())
    this.sockets.changed(['chat'])
  }

  async reply(mid: string, body: ReplyBody): Promise<Message | null> {
    const current = this.store.find(mid)
    if (!current || current.status !== 'running') return current
    this.store.setMeta('lastSeen', Date.now())
    return this.finish(mid, body)
  }

  private finish(mid: string, body: ReplyBody): Message {
    if (body.model && body.model !== this.store.meta('model')) this.store.setMeta('model', body.model)
    if (body.workdir !== this.store.meta('workdir')) {
      if (body.workdir) this.store.setMeta('workdir', body.workdir)
      else this.store.deleteMeta('workdir')
    }
    const turn = this.store.finish(mid, body)
    this.settled(turn, turn.message.status === 'done' ? 'done' : body.error ? 'error' : 'exit')
    return turn.message
  }

  // A turn that arrived through the agent's other server or was typed in its terminal, or a line between turns. Only the
  // size limit applies; repeating a copy (same sourceId) updates the one row.
  async copy(b: CopyBody): Promise<{ ok: true; message: Message; created: boolean } | { ok: false; status: 404 | 413; error: string }> {
    if (this.store.meta('address') === undefined) return { ok: false, status: 404, error: 'not found' }
    if (utf8Bytes(b.text) > MAX_TEXT_BYTES) return { ok: false, status: 413, error: 'message too large' }
    const existing = this.store.findCopy(b.sourceId)
    const mid = existing?.id ?? crypto.randomUUID()
    if (!existing) this.store.addCopy(mid, b)
    return { ok: true, created: !existing, message: b.reply ? this.finish(mid, b.reply) : this.store.find(mid)! }
  }

  async alarm(): Promise<void> {
    this.store.deleteCreatedBefore(Date.now() - RETENTION_MS)
    if (this.store.meta('address') !== undefined) await this.ctx.storage.setAlarm(Date.now() + DAY_MS)
    await this.worker.step?.()
  }
}
