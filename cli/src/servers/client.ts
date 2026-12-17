import * as tls from 'node:tls'
import { Connection, type Hears } from './connection.js'
import type { AgentStatus, CopyBody, Message, Post, ReplyBody, RoomState, Running } from '../protocol/types.js'
import { PROTOCOL } from '../protocol/version.js'

export type Upload = { name: string; blob: Blob }

// over: the plan limit an account went over (403), and when it resets.
export class ServerError extends Error {
  constructor(public status: number, public detail?: string, public over?: { limit: string; resetsAt: number }) {
    super(detail ? `server ${status}: ${detail}` : `server ${status}`)
  }
}

export const notFound = (e: unknown) => e instanceof ServerError && e.status === 404

// Replies the server will never accept (message gone, already failed by a restart) must not be retried forever.
export const isPermanent = (e: unknown) =>
  e instanceof ServerError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)

const enc = encodeURIComponent

// Node's fetch rejects with TypeError('fetch failed') and hides the DNS, TLS, or timeout error on `cause`.
function causeText(error: unknown): string {
  const parts: string[] = []
  const seen = new Set<unknown>()
  for (let current: unknown = error; current && typeof current === 'object' && !seen.has(current); current = (current as { cause?: unknown }).cause) {
    seen.add(current)
    const e = current as { message?: unknown; code?: unknown }
    const message = typeof e.message === 'string' ? e.message : ''
    const code = typeof e.code === 'string' ? e.code : ''
    if (message && message !== 'fetch failed') parts.push(code && !message.includes(code) ? `${code} ${message}` : message)
    else if (code) parts.push(code)
  }
  return parts.join(': ') || 'the connection failed'
}

const UNTRUSTED = /SELF_SIGNED_CERT|UNABLE_TO_VERIFY_LEAF|UNABLE_TO_GET_ISSUER|CERT_UNTRUSTED/
const HINT = '. If a proxy inspects HTTPS, set NODE_EXTRA_CA_CERTS to its root certificate (a .pem file).'
let systemRoots = false

// Node trusts only its own roots, so a proxy that inspects HTTPS fails here even when the system, like curl and
// browsers, trusts its root. Reading the system's roots takes about 100 ms, so it happens only then, and once.
export const fetchTrusting: typeof fetch = async (input, init) => {
  try { return await fetch(input, init) } catch (e) {
    if (systemRoots || typeof tls.setDefaultCACertificates !== 'function' || !UNTRUSTED.test(causeText(e))) throw e
    systemRoots = true
    tls.setDefaultCACertificates([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])
    return fetch(input, init)
  }
}

// A message once its turn is over. Until then each is told what every read of it found, and says how many seconds the
// next read may wait: a minute, when there is no each.
export async function settled(client: Pick<ServerClient, 'getMessage'>, owner: string, id: string, message: Message,
  each: (m: Message) => number | Promise<number> = () => 60): Promise<Message> {
  while (message.status !== 'done' && message.status !== 'failed') message = await client.getMessage(owner, id, message.id, await each(message))
  return message
}

export class ServerClient {
  private base: string

  constructor(url: string, private fetchImpl: typeof fetch = fetchTrusting) {
    this.base = url.replace(/\/+$/, '')
  }

  private async call(token: string | undefined, method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    const url = this.base + path
    let res: Response
    try {
      const json = body !== undefined && !(body instanceof FormData)
      res = await this.fetchImpl(url, {
        method, signal,
        headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(json && { 'Content-Type': 'application/json' }) },
        body: json ? JSON.stringify(body) : body as FormData | undefined,
      })
    } catch (e) {
      const cause = causeText(signal?.aborted ? signal.reason ?? e : e)
      throw new Error(`Could not reach ${url}: ${cause}${UNTRUSTED.test(cause) ? HINT : ''}`)
    }
    if (!res.ok) {
      const j = (await res.json().catch(() => null)) as { error?: unknown; limit?: unknown; resetsAt?: unknown } | null
      const over = typeof j?.limit === 'string' && typeof j.resetsAt === 'number' ? { limit: j.limit, resetsAt: j.resetsAt } : undefined
      throw new ServerError(res.status, typeof j?.error === 'string' ? j.error : undefined, over)
    }
    return res
  }

  private async json<T>(token: string | undefined, method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    return (await this.call(token, method, path, body, signal)).json() as Promise<T>
  }

  register(owner: string, b: Running & { name: string; machine: string }) {
    return this.json<{ address: string; id: string; agentToken: string; url?: string; protocol?: number; live?: true }>(owner, 'POST', '/agents', { ...b, protocol: PROTOCOL })
  }

  boot(agentToken: string, id: string, b: Running) {
    return this.json<{ address: string; id: string; agentToken: string; protocol?: number; live?: true }>(agentToken, 'POST', `/agents/${enc(id)}/boot`, { ...b, protocol: PROTOCOL })
  }

  async list(owner: string) { return (await this.status(owner)).agents }

  // A server from before doctor sends no version.
  async status(owner: string, signal?: AbortSignal): Promise<{ version?: string; agents: AgentStatus[] }> {
    const res = await this.call(owner, 'GET', '/agents', undefined, signal)
    return { version: res.headers.get('X-Volo-Version') ?? undefined, agents: await res.json() as AgentStatus[] }
  }

  rotate(owner: string, id: string) { return this.json<{ url: string }>(owner, 'POST', `/agents/${enc(id)}/rotate`) }

  chat(owner: string, signal?: AbortSignal) { return this.json<{ url: string }>(owner, 'POST', '/signin', undefined, signal) }

  async remove(owner: string, id: string): Promise<void> { await this.call(owner, 'DELETE', `/agents/${enc(id)}`) }

  // GitHub sign-in, on a server with accounts.
  startLogin() {
    return this.json<{ deviceCode: string; userCode: string; verificationUri: string; interval: number }>(undefined, 'POST', '/auth/device',
      undefined, AbortSignal.timeout(10_000))
  }

  pollLogin(deviceCode: string) {
    return this.json<{ token: string; login: string } | { pending: true; interval?: number }>(undefined, 'POST', '/auth/device/poll',
      { deviceCode }, AbortSignal.timeout(10_000))
  }

  async logout(owner: string, signal?: AbortSignal): Promise<void> { await this.call(owner, 'POST', '/auth/logout', undefined, signal) }

  send(owner: string, id: string, text: string, waitS: number, files: Upload[] = []) {
    const path = `/agents/${enc(id)}/messages?wait=${waitS}`
    if (!files.length) return this.json<Message>(owner, 'POST', path, { text })
    const form = new FormData()
    form.append('text', text)
    for (const f of files) form.append('file', f.blob, f.name)
    return this.json<Message>(owner, 'POST', path, form)
  }

  rooms(owner: string) { return this.json<RoomState[]>(owner, 'GET', '/rooms') }

  changeRoom(owner: string, name: string, change: { add?: string[]; remove?: string[]; turns?: number | null; paused?: boolean }) {
    return this.json<RoomState>(owner, 'PUT', `/rooms/${enc(name)}`, change)
  }

  async closeRoom(owner: string, name: string): Promise<void> { await this.call(owner, 'DELETE', `/rooms/${enc(name)}`) }

  post(owner: string, name: string, text: string) { return this.json<Post>(owner, 'POST', `/rooms/${enc(name)}/posts`, { text }) }

  posts(owner: string, name: string, since: number) {
    return this.json<{ posts: Post[]; state: RoomState }>(owner, 'GET', `/rooms/${enc(name)}/posts?since=${since}`)
  }

  async file(agentToken: string, id: string, mid: string, n: number): Promise<Uint8Array> {
    const res = await this.call(agentToken, 'GET', `/agents/${enc(id)}/messages/${enc(mid)}/files/${n}`, undefined, AbortSignal.timeout(120_000))
    return new Uint8Array(await res.arrayBuffer())
  }

  getMessage(owner: string, id: string, mid: string, waitS: number) {
    return this.json<Message>(owner, 'GET', `/agents/${enc(id)}/messages/${enc(mid)}?wait=${waitS}`)
  }

  connect(agentToken: string, id: string, on: Hears = {}): Connection {
    return new Connection(`${this.base.replace(/^http/, 'ws')}/agents/${enc(id)}/connect`, agentToken, on)
  }

  copy(agentToken: string, id: string, b: CopyBody) {
    return this.json<Message>(agentToken, 'POST', `/agents/${enc(id)}/copies`, b, AbortSignal.timeout(10_000))
  }

  async reply(agentToken: string, id: string, mid: string, body: ReplyBody): Promise<void> {
    await this.call(agentToken, 'POST', `/agents/${enc(id)}/messages/${enc(mid)}/reply`, body)
  }
}
