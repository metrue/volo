import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { asks, base, call, connect, handed, register, settle } from '../frames'

// A server that holds Apple's key (vitest.config.ts), with Apple's service faked: what it was asked, and what it says.
const OWNER = 'owner-secret', device = 'ab'.repeat(32)
type Asked = { url: string; headers: Record<string, string>
  body: { aps: { alert: { title: string; 'loc-key': string }; 'thread-id': string }; relay: string; agent: string; message?: string; ask?: string } }
let asked: Asked[] = [], answer: () => Response

beforeEach(() => {
  asked = []
  answer = () => new Response(null, { status: 200 })
  const real = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const req = new Request(input, init)
    if (new URL(req.url).host !== 'apple.test') return real(input, init)
    asked.push({ url: req.url, headers: Object.fromEntries(req.headers), body: await req.json() })
    return answer()
  })
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const token of [device, 'cd'.repeat(32)]) await call('DELETE', `/d/devices/${token}`, { token: OWNER })
})

let seq = 0
async function agent() {
  const a = (await register(OWNER, `push${seq++}`)).body
  return { ...a, socket: await connect(a.id, a.agentToken) }
}
const send = (id: string, text: string) => call('POST', `/d/workers/${id}/messages`, { token: OWNER, body: { text } })
const reply = (a: { id: string; agentToken: string }, mid: string, body: object) =>
  call('POST', `/agents/${a.id}/messages/${mid}/reply`, { token: a.agentToken, body: { exitCode: 0, reply: 'the secret answer', stderr: '', ...body } })
// A push leaves after the reply is answered, so a test waits for it to arrive.
const told = (n: number) => vi.waitFor(() => expect(asked).toHaveLength(n), { timeout: 4000 })
const enlist = (token = device, body: object = {}) => call('PUT', `/d/devices/${token}`, { token: OWNER, body })

test('a settled message tells each device who answered, and never what', async () => {
  const a = await agent()
  expect((await enlist()).status).toBe(204)
  expect((await enlist('cd'.repeat(32), { sandbox: true })).status).toBe(204)
  await send(a.id, 'a private question')
  const { id: mid } = await handed(a.socket)
  await reply(a, mid, {})
  await told(2)
  expect(asked.map((r) => r.url).sort()).toEqual([`https://apple.test/3/device/${device}`, `https://apple.test/3/device/${'cd'.repeat(32)}`])
  const { headers, body } = asked[0]
  expect(headers).toMatchObject({ 'apns-topic': 'science.volo.Test', 'apns-push-type': 'alert', 'apns-collapse-id': mid })
  expect(body).toEqual({ aps: { alert: { title: a.address, 'loc-key': 'Replied' }, sound: 'default', 'thread-id': a.id }, relay: base, agent: a.id, message: mid })
  expect(JSON.stringify(asked)).not.toMatch(/secret answer|private question/)

  const [head, claims, signature] = headers.authorization.replace('bearer ', '').split('.')
  const part = (s: string) => JSON.parse(atob(s.replace(/-/g, '+').replace(/_/g, '/')))
  expect(part(head)).toEqual({ alg: 'ES256', kid: 'KEYID12345' })
  expect(part(claims)).toMatchObject({ iss: 'TEAMID1234' })
  expect(atob(signature.replace(/-/g, '+').replace(/_/g, '/'))).toHaveLength(64)
})

test('a failed message says so; a copy from the other server tells no one', async () => {
  const a = await agent()
  await enlist()
  await send(a.id, 'x')
  const { id: mid } = await handed(a.socket)
  await reply(a, mid, { exitCode: 1, error: 'exit 1' })
  await told(1)
  expect(asked.map((r) => r.body.aps.alert['loc-key'])).toEqual(['Failed'])
  const copy = { sourceId: 's1', text: 'sent there', createdAt: Date.now(), origin: 'local', reply: { exitCode: 0, reply: 'ok', stderr: '' } }
  expect((await call('POST', `/agents/${a.id}/copies`, { token: a.agentToken, body: copy })).status).toBe(200)
  await settle()
  expect(asked).toHaveLength(1)
})

const secret = (...ids: string[]) => ids.map((id) => ({ id, tool: 'Bash', text: 'rm -rf the secret folder' }))

test('a permission prompt tells each device once that the agent asks, and never for what', async () => {
  const a = await agent()
  await enlist()
  asks(a.socket, secret('abcde'))
  await told(1)
  const { headers, body } = asked[0]
  expect(headers).toMatchObject({ 'apns-collapse-id': 'abcde' })
  expect(body).toEqual({ aps: { alert: { title: a.address, 'loc-key': 'Asking' }, sound: 'default', 'thread-id': a.id }, relay: base, agent: a.id, ask: 'abcde' })
  expect(JSON.stringify(asked)).not.toMatch(/secret|Bash/)
  asks(a.socket, secret('abcde', 'fghij'))
  await told(2)
  expect(asked[1].body.ask).toBe('fghij')
  asks(await connect(a.id, a.agentToken), secret('abcde', 'fghij'))
  await settle()
  expect(asked).toHaveLength(2)
})

test('a device Apple says is gone is forgotten; one it only failed is kept; a removed one is not told', async () => {
  const a = await agent()
  await enlist()
  const turn = async () => {
    await send(a.id, 'x')
    await reply(a, (await handed(a.socket)).id, {})
  }
  const quiet = async () => {
    await turn()
    await settle()
    expect(asked).toHaveLength(2)
  }
  answer = () => Response.json({ reason: 'TooManyRequests' }, { status: 429 })
  await turn()
  await told(1)
  answer = () => Response.json({ reason: 'Unregistered' }, { status: 410 })
  await turn()
  await told(2)
  await settle()
  await quiet()
  await enlist()
  expect((await call('DELETE', `/d/devices/${device}`, { token: OWNER })).status).toBe(204)
  await quiet()
})

test('a device is enlisted by the owner only, under a token Apple could have made', async () => {
  expect((await call('PUT', `/d/devices/${device}`, { token: 'wrong', body: {} })).status).toBe(401)
  expect((await call('PUT', `/d/devices/${device}`, { body: {} })).status).toBe(403)
  expect((await enlist('not-a-token')).status).toBe(404)
})
