import { MAX_ASKS } from '../protocol/limits.js'
import { PING, PONG, REPLACED, SUBPROTOCOL, TOKEN_PREFIX, type ServerFrame, type WorkerFrame } from '../protocol/socket.js'
import type { Ask, Message } from '../protocol/types.js'

const PING_MS = 20_000

export type Hears = { onAnswer?: () => void; onVerdict?: (id: string, allow: boolean) => void }

// A worker's WebSocket to one server (protocol 3). It stays open, so the server counts the worker as online and pushes
// it messages without being polled. A ping goes out every pingMs; a socket that leaves one unanswered is dropped, and
// a dropped socket is opened again at the next ping, turn or not, so a takeover by another "volo up" is noticed.
// onAnswer runs whenever the server answers: the socket opens, a pong or a message arrives. onVerdict takes the owner's
// answer to a permission prompt the worker said its session waits on, the newest MAX_ASKS of which the server is told.
export class Connection {
  private takeover = new AbortController()
  // Aborted once the server closes the socket because another "volo up" holds the agent, or the agent was removed.
  readonly replaced = this.takeover.signal
  // The socket being opened or open; any other has been dropped and its events are ignored.
  private socket?: WebSocket
  private opening?: Promise<WebSocket>
  private waiter?: { resolve: (m: Message) => void; reject: (e: Error) => void }
  private answered = true
  // Why the last socket was dropped, and why the connection ended for good: closed here, or replaced.
  private lost = new Error('connection lost')
  private ended?: Error
  private timer: NodeJS.Timeout
  private Socket: typeof WebSocket
  private onAnswer?: () => void
  private onVerdict?: (id: string, allow: boolean) => void
  // Why the worker can take no message now, and the prompts its session waits on: the server keeps them with the
  // socket, so each new socket is told again.
  private noted: string | null = null
  private asked: Ask[] = []

  constructor(private url: string, private token: string,
    o: { pingMs?: number; WebSocket?: typeof WebSocket } & Hears = {}) {
    this.timer = setInterval(() => this.ping(), o.pingMs ?? PING_MS)
    this.timer.unref()
    this.Socket = o.WebSocket ?? WebSocket
    this.onAnswer = o.onAnswer
    this.onVerdict = o.onVerdict
  }

  // Tells the server this worker holds no message from it, and resolves with the next one it pushes.
  async next(): Promise<Message> {
    const ws = await this.open()
    if (ws !== this.socket) throw this.lost
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject }
      this.send(ws, { type: 'ready' })
    })
  }

  note(text: string | null) {
    if (text === this.noted) return
    this.noted = text
    if (this.socket?.readyState === this.Socket.OPEN) this.send(this.socket, { type: 'note', text })
  }

  asks(list: Ask[]) {
    this.asked = list.slice(-MAX_ASKS)
    if (this.socket?.readyState === this.Socket.OPEN) this.send(this.socket, { type: 'asks', asks: this.asked })
  }

  async progress(mid: string, lines: string[]): Promise<void> {
    if (this.socket?.readyState !== this.Socket.OPEN) throw new Error('not connected')
    this.send(this.socket, { type: 'progress', mid, lines })
  }

  close() {
    this.ended = new Error('closed')
    clearInterval(this.timer)
    this.drop(this.ended)
  }

  private open(): Promise<WebSocket> {
    if (this.ended) return Promise.reject(this.ended)
    return this.opening ??= new Promise((resolve, reject) => {
      const ws = this.socket = new this.Socket(this.url, [SUBPROTOCOL, TOKEN_PREFIX + this.token])
      ws.addEventListener('open', () => {
        if (this.noted !== null) this.send(ws, { type: 'note', text: this.noted })
        if (this.asked.length) this.send(ws, { type: 'asks', asks: this.asked })
        resolve(ws)
        this.heard()
      })
      ws.addEventListener('message', (e) => { if (ws === this.socket) this.receive(e.data) })
      const end = (err: Error) => {
        reject(err)
        if (ws === this.socket) this.drop(err)
      }
      // Node 22's WebSocket may report a refused connection with an error and no close.
      ws.addEventListener('error', () => end(new Error('connection failed')))
      ws.addEventListener('close', (e) => {
        const err = new Error(e.code === REPLACED ? 'replaced' : `connection closed (${e.code})`)
        if (e.code === REPLACED) { this.ended = err; this.takeover.abort() }
        end(err)
      })
    })
  }

  private receive(data: unknown) {
    this.heard()
    if (data === PONG) return
    let frame: ServerFrame
    try { frame = JSON.parse(String(data)) as ServerFrame } catch { return }
    if (frame.type === 'verdict') return this.onVerdict?.(frame.id, frame.allow)
    if (frame.type !== 'message' || !this.waiter) return
    const { resolve } = this.waiter
    this.waiter = undefined
    resolve(frame.message)
  }

  private heard() {
    this.answered = true
    this.onAnswer?.()
  }

  private ping() {
    if (this.ended) return
    if (!this.socket) { this.open().catch(() => {}); return }
    if (this.socket.readyState !== this.Socket.OPEN) return
    if (!this.answered) { this.drop(new Error('the server stopped answering')); return }
    this.answered = false
    this.socket.send(PING)
  }

  // Forgets the socket at once: a dead connection may take long to report its close.
  private drop(err: Error) {
    const ws = this.socket, waiter = this.waiter
    this.socket = this.opening = this.waiter = undefined
    this.lost = err
    try { ws?.close(1000) } catch { /* already closing */ }
    waiter?.reject(err)
  }

  private send(ws: WebSocket, frame: WorkerFrame) {
    ws.send(JSON.stringify(frame))
  }
}
