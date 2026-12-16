import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'
import { PROTOCOL } from '../../protocol/version'
import { asks, connect, ready, settle, type Socket } from './frames'

const worker = (exports as unknown as { default: Fetcher }).default
const OWNER = 'owner-secret'
const base = 'https://server.test'
let seq = 0
const uniq = () => `s${Date.now().toString(36)}${seq++}`

const call = (method: string, path: string, token: string, body?: unknown) => worker.fetch(new Request(base + path, {
  method, headers: { Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) }))

async function register(more: object = {}) {
  const res = await call('POST', '/agents', OWNER, { name: uniq(), machine: 'box', harness: 'claude', ...more })
  return await res.json() as { id: string; agentToken: string; protocol: number; live?: true }
}
const status = async (id: string) => (await (await call('GET', '/agents', OWNER)).json() as Array<Record<string, unknown>>)
  .find((w) => w.id === id)!
const note = (s: Socket, text: string | null) => s.ws.send(JSON.stringify({ type: 'note', text }))

const send = (id: string, text: string) => call('POST', `/agents/${id}/messages`, OWNER, { text })
const message = async (id: string, mid: string) => await (await call('GET', `/agents/${id}/messages/${mid}`, OWNER)).json() as
  { status: string; progress?: string[]; error?: string; reply?: string }

test('register and boot answer this protocol', async () => {
  const a = await register()
  expect(a.protocol).toBe(PROTOCOL)
  const boot = await call('POST', `/agents/${a.id}/boot`, a.agentToken, { harness: 'claude' })
  expect((await boot.json() as { protocol: number }).protocol).toBe(PROTOCOL)
})

test('register and boot say they know live sessions only to a worker that runs one', async () => {
  const live = await register({ live: true }), plain = await register()
  expect(live.live).toBe(true)
  expect(plain).not.toHaveProperty('live')
  const boot = async (a: { id: string; agentToken: string }, more: object) =>
    await (await call('POST', `/agents/${a.id}/boot`, a.agentToken, { harness: 'claude', ...more })).json()
  expect(await boot(live, { live: true })).toMatchObject({ live: true })
  expect(await boot(plain, {})).not.toHaveProperty('live')
  expect(await status(live.id)).toMatchObject({ live: true })
  expect(await status(plain.id)).not.toHaveProperty('live')
  expect((await call('POST', '/agents', OWNER, { name: uniq(), machine: 'box', harness: 'claude', live: 'yes' })).status).toBe(400)
})

test('a note holds every message and says why; clearing it hands over the oldest', async () => {
  const a = await register({ live: true })
  const s = await connect(a.id, a.agentToken)
  note(s, 'waiting for the session to start')
  ready(s)
  const sent = await (await send(a.id, 'held')).json() as { id: string }
  await settle()
  expect(s.frames).toEqual([])
  expect(await status(a.id)).toMatchObject({ online: false, live: true, note: 'waiting for the session to start', queued: 1 })
  note(s, null)
  expect(JSON.parse(await s.next()).message.id).toBe(sent.id)
  const free = await status(a.id)
  expect(free.online).toBe(true)
  expect(free).not.toHaveProperty('note')
})

test('a note belongs to its socket: it shows cut to a line, and the next socket starts without it', async () => {
  const a = await register({ live: true })
  const s = await connect(a.id, a.agentToken)
  note(s, 'x'.repeat(600))
  await settle()
  expect((await status(a.id)).note).toBe('x'.repeat(500))
  const again = await connect(a.id, a.agentToken)
  expect((await s.closed).code).toBe(1000)
  expect(await status(a.id)).not.toHaveProperty('note')
  ready(again)
  const sent = await (await send(a.id, 'on the new socket')).json() as { id: string }
  expect(JSON.parse(await again.next()).message.id).toBe(sent.id)
})

test('asks show cut to size while their socket is open; a list out of shape is ignored; the next socket starts without them', async () => {
  const a = await register({ live: true })
  const s = await connect(a.id, a.agentToken)
  asks(s, [{ id: 'abcde', tool: 'B'.repeat(150), text: 't'.repeat(600), input: 'i'.repeat(600) }, { id: 'fghij', tool: 'Bash', text: 'ls' }])
  await settle()
  expect((await status(a.id)).asks).toEqual([{ id: 'abcde', tool: 'B'.repeat(100), text: 't'.repeat(500), input: 'i'.repeat(500) },
    { id: 'fghij', tool: 'Bash', text: 'ls' }])
  expect(await status(a.id)).toMatchObject({ online: true })
  for (const wrong of [[{ id: 'a b', tool: 'Bash', text: 'ls' }], [{ id: 'abcde', tool: 'Bash' }], Array(11).fill({ id: 'x', tool: 'Bash', text: 'ls' }), 'abcde']) {
    asks(s, wrong)
  }
  await settle()
  expect((await status(a.id)).asks).toHaveLength(2)
  asks(s, [])
  await settle()
  expect(await status(a.id)).not.toHaveProperty('asks')
  asks(s, [{ id: 'abcde', tool: 'Bash', text: 'ls' }])
  await settle()
  const again = await connect(a.id, a.agentToken)
  expect((await s.closed).code).toBe(1000)
  expect(await status(a.id)).not.toHaveProperty('asks')
  again.ws.close()
})

test('a ready worker is pushed the message sent to it, which is then running', async () => {
  const a = await register()
  const s = await connect(a.id, a.agentToken)
  ready(s)
  await settle()
  const sent = await (await send(a.id, 'hello')).json() as { id: string }
  const frame = JSON.parse(await s.next()) as { type: string; message: { id: string; text: string } }
  expect(frame).toMatchObject({ type: 'message', message: { id: sent.id, text: 'hello' } })
  expect((await message(a.id, sent.id)).status).toBe('running')
})

test('ready takes the oldest queued message at once, and a worker that is not ready is sent nothing', async () => {
  const a = await register()
  const s = await connect(a.id, a.agentToken)
  const first = await (await send(a.id, 'first')).json() as { id: string }
  await send(a.id, 'second')
  await settle()
  expect(s.frames).toEqual([])
  ready(s)
  expect(JSON.parse(await s.next()).message.id).toBe(first.id)
})

test('progress frames show on the message, and the reply finishes it', async () => {
  const a = await register()
  const s = await connect(a.id, a.agentToken)
  ready(s)
  const sent = await (await send(a.id, 'work')).json() as { id: string }
  await s.next()
  s.ws.send(JSON.stringify({ type: 'progress', mid: sent.id, lines: ['reading', 'writing'] }))
  s.ws.send(JSON.stringify({ type: 'progress', mid: sent.id, lines: [] }))
  s.ws.send('not json')
  await settle()
  expect((await message(a.id, sent.id)).progress).toEqual(['reading', 'writing'])
  await call('POST', `/agents/${a.id}/messages/${sent.id}/reply`, a.agentToken, { exitCode: 0, reply: 'done', stderr: '' })
  expect(await message(a.id, sent.id)).toMatchObject({ status: 'done', reply: 'done' })
})

test('a worker that says ready again has lost the message it was running, which fails as not delivered', async () => {
  const a = await register()
  const s = await connect(a.id, a.agentToken)
  ready(s)
  const sent = await (await send(a.id, 'lost')).json() as { id: string }
  await s.next()
  const again = await connect(a.id, a.agentToken)
  expect((await s.closed).code).toBe(1000)
  ready(again)
  await settle()
  expect(await message(a.id, sent.id)).toMatchObject({ status: 'failed', error: 'not delivered' })
})

test('the worker is online while its socket is open and pings are answered, and offline from when it closes', async () => {
  const a = await register()
  expect((await status(a.id)).online).toBe(false)
  const s = await connect(a.id, a.agentToken)
  expect((await status(a.id)).online).toBe(true)
  s.ws.send('ping')
  expect(await s.next()).toBe('pong')
  const closing = Date.now()
  s.ws.close(1000)
  await settle()
  const closed = await status(a.id)
  expect(closed.online).toBe(false)
  expect(closed.lastSeen as number).toBeGreaterThanOrEqual(closing)
})

test('another volo up boot closes the socket as replaced, and the old token is refused with the same code', async () => {
  const a = await register()
  const s = await connect(a.id, a.agentToken)
  await call('POST', `/agents/${a.id}/boot`, a.agentToken, { harness: 'claude' })
  expect((await s.closed).code).toBe(4001)
  const stale = await connect(a.id, a.agentToken)
  expect((await stale.closed).code).toBe(4001)
})

test('removing the agent closes its socket as replaced', async () => {
  const a = await register()
  const s = await connect(a.id, a.agentToken)
  await call('DELETE', `/agents/${a.id}`, OWNER)
  expect((await s.closed).code).toBe(4001)
})
