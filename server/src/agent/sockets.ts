import { ASK_TOOL_CHARS, isProgress, MAX_ASKS, PROGRESS_LINE_CHARS } from '../../../protocol/limits'
import { PING, PONG, SUBPROTOCOL, TOKEN_PREFIX, type ServerFrame, type WorkerFrame } from '../../../protocol/socket'
import type { Ask, Message } from '../../../protocol/types'
import { upgrade } from '../http/respond'
import type { FeedFrame } from '../pages/live'

// note: why the worker can take no message now, as it said.
type Worker = { ready: boolean; connectedAt: number; note?: string }
// A page or chat watching the agent, and the feed revision it has seen.
export type Viewer = 'page' | 'chat'
type Watching = { rev: number | null }
const WORKER = 'worker'

const attachment = <T>(ws: WebSocket) => ws.deserializeAttachment() as T
const send = (ws: WebSocket, frame: ServerFrame | FeedFrame) => ws.send(JSON.stringify(frame))

// The socket helpers the agent and the directory share. A socket is accepted on the object, so it outlives the
// object's sleep, and pings are answered without waking it.
export const answerPings = (ctx: DurableObjectState) => ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG))

export function accept(ctx: DurableObjectState, tag?: string, protocol?: string): [WebSocket, Response] {
  const [client, server] = Object.values(new WebSocketPair())
  ctx.acceptWebSocket(server, tag ? [tag] : [])
  return [server, upgrade(client, protocol)]
}

export function sendAll(sockets: WebSocket[], data: string) {
  for (const ws of sockets) {
    try { ws.send(data) } catch { /* closing */ }
  }
}

export function closeAll(sockets: WebSocket[], code: number, reason: string) {
  for (const ws of sockets) {
    try { ws.close(code, reason) } catch { /* already closing */ }
  }
}

export const socketToken = (req: Request) => (req.headers.get('Sec-WebSocket-Protocol') ?? '').split(',')
  .map((p) => p.trim()).find((p) => p.startsWith(TOKEN_PREFIX))?.slice(TOKEN_PREFIX.length)

export function parseFrame(data: string | ArrayBuffer): WorkerFrame | null {
  try {
    const f = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data)) as Record<string, unknown>
    if (f.type === 'ready') return { type: 'ready' }
    if (f.type === 'progress' && typeof f.mid === 'string' && isProgress(f.lines)) return { type: 'progress', mid: f.mid, lines: f.lines }
    if (f.type === 'note' && f.text === null) return { type: 'note', text: null }
    if (f.type === 'note' && typeof f.text === 'string' && f.text) return { type: 'note', text: f.text.slice(0, PROGRESS_LINE_CHARS) }
    if (f.type === 'asks' && Array.isArray(f.asks) && f.asks.length <= MAX_ASKS) {
      const asks = f.asks.map(parseAsk)
      if (!asks.includes(null)) return { type: 'asks', asks: asks as Ask[] }
    }
  } catch { /* not JSON */ }
  return null
}

const ASK_ID = /^[\w-]{1,64}$/

function parseAsk(a: unknown): Ask | null {
  const { id, tool, text, input } = (a ?? {}) as Record<string, unknown>
  if (typeof id !== 'string' || !ASK_ID.test(id) || typeof tool !== 'string' || typeof text !== 'string') return null
  if (input !== undefined && typeof input !== 'string') return null
  return { id, tool: tool.slice(0, ASK_TOOL_CHARS), text: text.slice(0, PROGRESS_LINE_CHARS),
    ...(input !== undefined && { input: input.slice(0, PROGRESS_LINE_CHARS) }) }
}

// The agent's WebSockets: its worker's, and those of the agent pages and chat pages watching it. The object sleeps between
// frames and is not billed for it: no timers run here, and what it must remember about a socket lives in the socket's
// attachment.
export class Sockets {
  // prepare: the message as the worker gets it, or null when there is nothing to run after all.
  constructor(private ctx: DurableObjectState, private claim: () => Message | null,
    private frame: (viewer: Viewer, rev: number | null) => FeedFrame | null,
    private prepare: (m: Message) => Promise<Message | null>) {
    answerPings(ctx)
  }

  isWorker(ws: WebSocket) {
    return this.ctx.getTags(ws).includes(WORKER)
  }

  // A worker connects once at a time: a new socket ends the one before it, which belongs to a connection that died.
  acceptWorker(): Response {
    this.close(WORKER, 1000, 'superseded')
    const [server, response] = accept(this.ctx, WORKER, SUBPROTOCOL)
    server.serializeAttachment({ ready: false, connectedAt: Date.now() } satisfies Worker)
    return response
  }

  // The worker is free: it gets the oldest queued message, or the next one sent once it has no note.
  ready(ws: WebSocket) {
    const message = attachment<Worker>(ws).note === undefined && this.claim()
    if (message) void this.hand(ws, message)
    else ws.serializeAttachment({ ...attachment<Worker>(ws), ready: true })
  }

  private async hand(ws: WebSocket, claimed: Message) {
    const message = await this.prepare(claimed)
    if (!message) return this.ready(ws)
    try { send(ws, { type: 'message', message }) } catch { /* closed meanwhile: its next ready fails the message */ }
  }

  // Sets or clears the worker's note, saying whether it changed; once it is cleared, a waiting message goes out.
  noted(ws: WebSocket, note: string | null): boolean {
    const { note: was, ...rest } = attachment<Worker>(ws)
    if ((was ?? null) === note) return false
    ws.serializeAttachment(note === null ? rest : { ...rest, note })
    if (note === null) this.deliver()
    return true
  }

  note(): string | undefined {
    return this.workers().map((ws) => attachment<Worker>(ws).note).find((n) => n !== undefined)
  }

  // Hands a newly queued message to the worker if it is waiting for one.
  deliver() {
    const ws = this.workers().find((w) => attachment<Worker>(w).ready && attachment<Worker>(w).note === undefined)
    const message = ws && this.claim()
    if (!ws || !message) return
    ws.serializeAttachment({ ...attachment<Worker>(ws), ready: false })
    void this.hand(ws, message)
  }

  // Hands the owner's verdict on a permission prompt to the worker, saying whether one was there to take it.
  verdict(id: string, allow: boolean): boolean {
    const ws = this.workers()[0]
    if (!ws) return false
    try { send(ws, { type: 'verdict', id, allow }) } catch { return false }
    return true
  }

  // When a connected worker was last heard from: its latest ping, else when it connected.
  lastHeard(): number | null {
    const times = this.workers().map((ws) => this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? attachment<Worker>(ws).connectedAt)
    return times.length ? Math.max(...times) : null
  }

  // A page or chat gets what changed since the revision it saw at once, then every change after it. The first
  // frame is read before the socket is accepted, so an agent that cannot be read refuses it.
  watch(viewer: Viewer, since: number | null): Response {
    const first = this.frame(viewer, since)
    const [server, response] = accept(this.ctx, viewer)
    server.serializeAttachment({ rev: first?.rev ?? since } satisfies Watching)
    if (first) send(server, first)
    return response
  }

  changed(viewers: Viewer[] = ['page', 'chat']) {
    for (const viewer of viewers) for (const ws of this.ctx.getWebSockets(viewer)) this.push(ws, viewer)
  }

  close(tag: typeof WORKER | Viewer, code: number, reason: string) {
    closeAll(this.ctx.getWebSockets(tag), code, reason)
  }

  private push(ws: WebSocket, viewer: Viewer) {
    const frame = this.frame(viewer, attachment<Watching>(ws).rev)
    if (!frame) return
    ws.serializeAttachment({ rev: frame.rev } satisfies Watching)
    sendAll([ws], JSON.stringify(frame))
  }

  // A socket its worker closed is still listed while the agent handles the close.
  private workers() {
    return this.ctx.getWebSockets(WORKER).filter((ws) => ws.readyState === WebSocket.OPEN)
  }
}
