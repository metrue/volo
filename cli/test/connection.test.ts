import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { MAX_ASKS } from '../src/protocol/limits.js'
import { Connection, type Hears } from '../src/servers/connection.js'
import type { Message } from '../src/protocol/types.js'

// Stands in for the server's end of each socket the connection opens.
class FakeSocket extends EventTarget {
  static OPEN = 1
  static opened: FakeSocket[] = []
  readyState = 0
  sent: string[] = []
  closedWith?: number
  constructor(public url: string, public protocols: string[]) { super(); FakeSocket.opened.push(this) }
  send(data: string) { this.sent.push(data) }
  close(code = 1005) { this.closedWith = code; this.readyState = 3 }
  accept() { this.readyState = 1; this.dispatchEvent(new Event('open')) }
  push(data: string) { this.dispatchEvent(Object.assign(new Event('message'), { data })) }
  end(code: number) { this.readyState = 3; this.dispatchEvent(Object.assign(new Event('close'), { code })) }
  fail() { this.readyState = 3; this.dispatchEvent(new Event('error')) }
}

const PING_MS = 1000
const msg: Message = { id: 'm1', text: 'hi', status: 'running', createdAt: 1 }
let answers = 0
const connect = (on: Hears = {}) => new Connection('ws://server.test/agents/a-m/connect', 'TOKEN',
  { WebSocket: FakeSocket as never, pingMs: PING_MS, onAnswer: () => { answers++ }, ...on })
const latest = () => FakeSocket.opened.at(-1)!
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => { vi.useFakeTimers(); FakeSocket.opened = []; answers = 0 })
afterEach(() => { vi.useRealTimers() })

test('next opens the socket with the token as a subprotocol, says ready, and resolves with the message pushed', async () => {
  const c = connect()
  const next = c.next()
  expect(latest()).toMatchObject({ url: 'ws://server.test/agents/a-m/connect', protocols: ['volo', 'bearer.TOKEN'] })
  latest().accept()
  await settle()
  expect(latest().sent).toEqual([JSON.stringify({ type: 'ready' })])
  latest().push(JSON.stringify({ type: 'message', message: msg }))
  expect(await next).toEqual(msg)
  expect(answers).toBe(2)
  c.close()
})

test('a close as replaced fails the wait, aborts replaced, and opens no socket again', async () => {
  const c = connect()
  const next = c.next().catch((e) => e)
  latest().accept()
  latest().end(4001)
  expect(await next).toEqual(new Error('replaced'))
  expect(c.replaced.aborted).toBe(true)
  await vi.advanceTimersByTimeAsync(PING_MS * 3)
  expect(FakeSocket.opened).toHaveLength(1)
  await expect(c.next()).rejects.toEqual(new Error('replaced'))
})

test('any other close fails the wait, and the next ping opens a new socket', async () => {
  const c = connect()
  const next = c.next().catch((e) => e)
  latest().accept()
  latest().end(1006)
  expect(await next).toEqual(new Error('connection closed (1006)'))
  await vi.advanceTimersByTimeAsync(PING_MS)
  expect(FakeSocket.opened).toHaveLength(2)
  c.close()
})

test('a pong keeps the socket; a ping left unanswered drops it and fails the wait', async () => {
  const c = connect()
  const next = c.next().catch((e) => e)
  const first = latest()
  first.accept()
  await vi.advanceTimersByTimeAsync(PING_MS)
  expect(first.sent.at(-1)).toBe('ping')
  first.push('pong')
  await vi.advanceTimersByTimeAsync(PING_MS)
  expect(first.closedWith).toBeUndefined()
  await vi.advanceTimersByTimeAsync(PING_MS)
  expect(await next).toEqual(new Error('the server stopped answering'))
  expect(first.closedWith).toBe(1000)
  first.end(1000)
  await vi.advanceTimersByTimeAsync(PING_MS)
  expect(FakeSocket.opened).toHaveLength(2)
  c.close()
})

test('progress goes over the open socket, and fails while none is open', async () => {
  const c = connect()
  await expect(c.progress('m1', ['reading'])).rejects.toThrow('not connected')
  void c.next().catch(() => {})
  latest().accept()
  await settle()
  await c.progress('m1', ['reading'])
  expect(latest().sent.at(-1)).toBe(JSON.stringify({ type: 'progress', mid: 'm1', lines: ['reading'] }))
  c.close()
})

test('a note goes over the open socket once, and again before ready on each new one until it is cleared', async () => {
  const c = connect()
  c.note('busy')
  void c.next().catch(() => {})
  const first = latest(), told = [JSON.stringify({ type: 'note', text: 'busy' }), JSON.stringify({ type: 'ready' })]
  first.accept()
  await settle()
  expect(first.sent).toEqual(told)
  first.end(1006)
  await vi.advanceTimersByTimeAsync(PING_MS)
  void c.next().catch(() => {})
  latest().accept()
  await settle()
  c.note('busy')
  expect(latest().sent).toEqual(told)
  c.note(null)
  expect(latest().sent.at(-1)).toBe(JSON.stringify({ type: 'note', text: null }))
  latest().end(1006)
  await vi.advanceTimersByTimeAsync(PING_MS)
  latest().accept()
  expect(latest().sent).toEqual([])
  c.close()
})

test('the newest prompts a session waits on go over the open socket, and again before ready on each new one; a verdict is handed on', async () => {
  const verdicts: Array<[string, boolean]> = []
  const c = connect({ onVerdict: (id, allow) => { verdicts.push([id, allow]) } })
  const ask = (id: string) => ({ id, tool: 'Bash', text: `touch ${id}` })
  const asks = Array.from({ length: MAX_ASKS }, (_, i) => ask(`a${i}`)), told = JSON.stringify({ type: 'asks', asks })
  c.asks([ask('older'), ...asks])
  void c.next().catch(() => {})
  latest().accept()
  await settle()
  expect(latest().sent).toEqual([told, JSON.stringify({ type: 'ready' })])
  latest().push(JSON.stringify({ type: 'verdict', id: 'a0', allow: true }))
  expect(verdicts).toEqual([['a0', true]])
  latest().end(1006)
  await vi.advanceTimersByTimeAsync(PING_MS)
  latest().accept()
  await settle()
  expect(latest().sent).toEqual([told])
  c.asks([])
  expect(latest().sent.at(-1)).toBe(JSON.stringify({ type: 'asks', asks: [] }))
  c.close()
})

test('a socket that fails with an error and no close fails the wait, and the next ping opens a new socket', async () => {
  const c = connect()
  const next = c.next().catch((e) => e)
  latest().fail()
  expect(await next).toEqual(new Error('connection failed'))
  await vi.advanceTimersByTimeAsync(PING_MS)
  expect(FakeSocket.opened).toHaveLength(2)
  c.close()
})
