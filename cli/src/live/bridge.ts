import { randomBytes } from 'node:crypto'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createServer as listen, type Server as SocketServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { signal, type Hook } from './hooks.js'
import type { Signal } from './session.js'

export type Delivery = { id: string; text: string; repeat?: true }
// A line to the channel: a message to deliver, or the owner's verdict on a permission prompt.
export type ToChannel = Delivery | { verdict: { id: string; allow: boolean } }
export type Listener = { signal(s: Signal): void; channel(connected: boolean): void }
// What the session needs of the bridge, so a test can stand in for it.
export type Edges = { deliver(d: Delivery): boolean; verdict(id: string, allow: boolean): boolean; listen(on: Listener): void }
// What one of Cursor's hooks tells, and the hook's connection, which the stop hook keeps open.
export type Hooked = (hook: Record<string, unknown>, from: Socket) => void

const MAX_BODY = 8 * 1024 * 1024

const parse = (json: string): unknown => { try { return JSON.parse(json) } catch { return undefined } }

// Where a session finds the volo claude or volo pi that started it: Claude's HTTP hooks on 127.0.0.1, at a path holding
// a secret, and a unix socket in a folder of its own for the session's signals and the channel: a short path, as a
// socket's must be. A hook is answered at once with an empty 200, which decides nothing. What the session tells it
// before anyone listens is kept for the first listener, since the session starts before volo serves it when the servers
// are slow to answer.
export class Bridge implements Edges {
  private channel?: Socket
  private on?: Listener
  private early: Array<(on: Listener) => void> = []
  private hooked?: Hooked

  private constructor(readonly url: string, readonly socket: string, private http: Server, private local: SocketServer) {}

  static async open(): Promise<Bridge> {
    const path = `/${randomBytes(16).toString('hex')}/hook`, socket = join(mkdtempSync(join(tmpdir(), 'volo-')), 's')
    let bridge: Bridge | undefined
    const http = createServer((req, res) => {
      if (req.method !== 'POST' || req.url !== path) { res.writeHead(404).end(); return }
      const chunks: Buffer[] = []
      let size = 0
      req.on('data', (c: Buffer) => { if ((size += c.length) <= MAX_BODY) chunks.push(c) })
      req.on('end', () => {
        res.writeHead(200).end()
        if (size <= MAX_BODY) bridge?.hook(parse(Buffer.concat(chunks).toString('utf8')))
      })
    })
    const local = listen((c) => bridge?.accept(c))
    await new Promise<void>((resolve, reject) => { http.once('error', reject).listen(0, '127.0.0.1', resolve) })
    await new Promise<void>((resolve, reject) => { local.once('error', reject).listen(socket, resolve) })
    chmodSync(socket, 0o600)
    const { port } = http.address() as { port: number }
    return bridge = new Bridge(`http://127.0.0.1:${port}${path}`, socket, http, local)
  }

  deliver(d: Delivery): boolean {
    return this.write(d)
  }

  verdict(id: string, allow: boolean): boolean {
    return this.write({ verdict: { id, allow } })
  }

  private write(line: ToChannel): boolean {
    if (!this.channel) return false
    this.channel.write(`${JSON.stringify(line)}\n`)
    return true
  }

  takeHooks(take: Hooked) {
    this.hooked = take
  }

  listen(on: Listener) {
    this.on = on
    for (const tell of this.early.splice(0)) tell(on)
  }

  close() {
    this.http.close()
    this.local.close()
    this.channel?.destroy()
    rmSync(dirname(this.socket), { recursive: true, force: true })
  }

  private hook(h: unknown) {
    if (!h || typeof h !== 'object') return
    const s = signal(h as Hook)
    this.tell((on) => on.signal(s))
  }

  tell(what: (on: Listener) => void) {
    if (this.on) what(this.on)
    else this.early.push(what)
  }

  // Claude's SessionStart hook sends one signal and goes; the channel says so and stays. Pi's extension is the channel,
  // and sends the session's signals too. Each of Cursor's hooks sends what it was told.
  private accept(c: Socket) {
    c.on('error', () => {})
    createInterface({ input: c }).on('line', (line) => {
      const m = parse(line) as { signal?: Signal; channel?: unknown; hook?: unknown } | null | undefined
      if (m?.hook && typeof m.hook === 'object') return this.hooked?.(m.hook as Record<string, unknown>, c)
      const s = m?.signal
      if (typeof s?.type === 'string') this.tell((on) => on.signal(s))
      if (m?.channel !== true) return
      this.channel?.destroy()
      this.channel = c
      this.tell((on) => on.channel(true))
      c.on('close', () => { if (this.channel === c) { this.channel = undefined; this.tell((on) => on.channel(false)) } })
    })
  }
}
