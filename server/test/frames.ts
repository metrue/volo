import { exports } from 'cloudflare:workers'
import { expect } from 'vitest'
import type { ServerFrame } from '../../protocol/socket'

export type Socket = {
  ws: WebSocket; frames: string[]; closed: Promise<{ code: number; reason: string }>
  next(): Promise<string>; json<T>(): Promise<T>
}

// The client end of a socket the server accepted: the frames it is sent, in order, and how it closed.
export function frames(res: Response): Socket {
  expect(res.status).toBe(101)
  const ws = res.webSocket!, frames: string[] = []
  let waiter: ((f: string) => void) | undefined
  ws.addEventListener('message', (e) => { const f = e.data as string; if (waiter) { waiter(f); waiter = undefined } else frames.push(f) })
  const closed = new Promise<{ code: number; reason: string }>((r) => ws.addEventListener('close', (e) => r({ code: e.code, reason: e.reason })))
  ws.accept()
  const next = () => frames.length ? Promise.resolve(frames.shift()!) : new Promise<string>((r) => { waiter = r })
  return { ws, frames, closed, next, json: async <T>() => JSON.parse(await next()) as T }
}

export const upgrade = { headers: { Upgrade: 'websocket' } }

export const worker = (exports as unknown as { default: Fetcher }).default
export const base = 'https://server.test'
export const watch = async (path: string, headers: Record<string, string> = {}) =>
  frames(await worker.fetch(new Request(base + path, { headers: { ...upgrade.headers, ...headers } })))
export const workerHeaders = (token: string) => ({ Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `volo, bearer.${token}` })
export const connect = async (id: string, token: string) =>
  frames(await worker.fetch(new Request(`${base}/agents/${id}/connect`, { headers: workerHeaders(token) })))
export const ready = (s: Socket) => s.ws.send(JSON.stringify({ type: 'ready' }))
export type Handed = Extract<ServerFrame, { type: 'message' }>
// The worker on this socket says ready and is handed a message, queued or sent later, which is then running.
export async function handed(socket: Socket) {
  ready(socket)
  return { ...(await socket.json<Handed>()).message, socket }
}
export const take = async (id: string, token: string) => handed(await connect(id, token))
export const progress = (s: Socket, mid: string, lines: unknown) => s.ws.send(JSON.stringify({ type: 'progress', mid, lines }))
export const asks = (s: Socket, list: unknown) => s.ws.send(JSON.stringify({ type: 'asks', asks: list }))
export const bash = (...ids: string[]) => ids.map((id) => ({ id, tool: 'Bash', text: 'touch x' }))
// A request as the CLI (token) or the chat (session, from origin, by default this server's) makes it.
export function call(method: string, path: string, o: { token?: string; body?: unknown; session?: string; origin?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(o.session && { Cookie: o.session, Origin: o.origin ?? base }), ...o.headers }
  if (o.token) headers.Authorization = `Bearer ${o.token}`
  const body = o.body === undefined ? undefined : JSON.stringify(o.body)
  return worker.fetch(new Request(base + path, { method, headers, body, redirect: 'manual' }))
}
export const settle = () => new Promise((r) => setTimeout(r, 50))

export const today = () => Math.floor(Date.now() / 86400_000)

export async function signIn(token: string) {
  const { url } = await (await call('POST', '/signin', { token })).json() as { url: string }
  return (await call('GET', new URL(url).pathname)).headers.get('Set-Cookie')!.split(';')[0]
}

export async function register(token: string, name: string, more: object = {}) {
  const res = await call('POST', '/agents', { token, body: { name, machine: 'box', harness: 'claude', ...more } })
  return { status: res.status, body: await res.json() as { id: string; address: string; agentToken: string; url: string; error?: string; limit?: string } }
}
