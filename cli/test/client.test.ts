import { expect, test } from 'vitest'
import { ServerClient, ServerError } from '../src/servers/client.js'

type Call = { url: string; method: string; auth: string | null; body: unknown }
function fake(...responses: Response[]) {
  const calls: Call[] = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    calls.push({ url, method: init.method ?? 'GET', auth: headers.get('Authorization'),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body })
    return responses.shift() ?? new Response(null, { status: 204 })
  }) as unknown as typeof fetch
  return { calls, client: new ServerClient('https://server.test/', fetchImpl) }
}
const json = (b: unknown, status = 200) => Response.json(b, { status })

test('client sends Authorization: Bearer and hits the documented paths', async () => {
  const { calls, client } = fake(
    json({ address: 'a@m', id: 'a-m', agentToken: 'AT' }), json([]), json({ url: 'u' }), undefined as never,
  )
  await client.register('OT', { name: 'a', machine: 'm', harness: 'pi' })
  await client.list('OT')
  await client.rotate('OT', 'a-m')
  await client.remove('OT', 'a-m')
  expect(calls.map((c) => [c.method, c.url, c.auth])).toEqual([
    ['POST', 'https://server.test/agents', 'Bearer OT'],
    ['GET', 'https://server.test/agents', 'Bearer OT'],
    ['POST', 'https://server.test/agents/a-m/rotate', 'Bearer OT'],
    ['DELETE', 'https://server.test/agents/a-m', 'Bearer OT'],
  ])
  expect(calls[0].body).toEqual({ name: 'a', machine: 'm', harness: 'pi', protocol: 3 })
})

test('client message and reply paths', async () => {
  const msg = { id: 'm1', text: 'hi', status: 'queued', createdAt: 1 }
  const { calls, client } = fake(json(msg, 202), json(msg), new Response(null, { status: 204 }))
  await client.send('OT', 'a-m', 'hi', 30)
  await client.getMessage('OT', 'a-m', 'm1', 5)
  const body = { exitCode: 0, reply: 'ok', stderr: '' }
  await client.reply('AT', 'a-m', 'm1', body)
  expect(calls.map((c) => [c.method, c.url, c.auth])).toEqual([
    ['POST', 'https://server.test/agents/a-m/messages?wait=30', 'Bearer OT'],
    ['GET', 'https://server.test/agents/a-m/messages/m1?wait=5', 'Bearer OT'],
    ['POST', 'https://server.test/agents/a-m/messages/m1/reply', 'Bearer AT'],
  ])
  expect(calls[0].body).toEqual({ text: 'hi' })
  expect(calls[2].body).toEqual(body)
})

test('a message with files is sent as a form, and a file is fetched with the agent token', async () => {
  const msg = { id: 'm1', text: 'see', status: 'queued', createdAt: 1 }
  const { calls, client } = fake(json(msg, 202), new Response(new Uint8Array([1, 2])))
  await client.send('OT', 'a-m', 'see', 30, [{ name: 'a.png', blob: new Blob([new Uint8Array([9])]) }])
  expect(await client.file('AT', 'a-m', 'm1', 0)).toEqual(new Uint8Array([1, 2]))
  const form = calls[0].body as FormData, file = form.get('file') as File
  expect([form.get('text'), file.name, file.size]).toEqual(['see', 'a.png', 1])
  expect(calls[1]).toMatchObject({ method: 'GET', url: 'https://server.test/agents/a-m/messages/m1/files/0', auth: 'Bearer AT' })
})

test('client throws ServerError with the status on non-2xx', async () => {
  const { client } = fake(json({ error: 'nope' }, 409), json({ error: 'unauthorized' }, 401), new Response('<html>', { status: 502 }))
  const err = await client.register('SECRET', { name: 'a', machine: 'm', harness: 'pi' }).catch((e) => e)
  expect(err).toBeInstanceOf(ServerError)
  expect(err.status).toBe(409)
  expect(err.message).toContain('nope')
  const replaced = await client.list('SECRET').catch((e) => e)
  expect(replaced).toMatchObject({ status: 401 })
  const bad = await client.list('SECRET').catch((e) => e)
  expect(bad.status).toBe(502)
  for (const e of [err, replaced, bad]) expect(e.message).not.toContain('SECRET')
})

test('client encodes ids in paths', async () => {
  const { calls, client } = fake(json({ url: 'u' }))
  await client.rotate('OT', '../x?y')
  expect(calls[0].url).toBe('https://server.test/agents/..%2Fx%3Fy/rotate')
})

test('boot posts the harness with the agent token', async () => {
  const { calls, client } = fake(json({ address: 'a@m', id: 'a-m', agentToken: 'NEW' }))
  expect(await client.boot('AT', 'a-m', { harness: 'codex' }))
    .toEqual({ address: 'a@m', id: 'a-m', agentToken: 'NEW' })
  expect(calls).toEqual([{ url: 'https://server.test/agents/a-m/boot', method: 'POST', auth: 'Bearer AT',
    body: { harness: 'codex', protocol: 3 } }])
})

test('copy posts to /agents/:id/copies with the agent token', async () => {
  const copied = { id: 'c1', text: 'hi', status: 'running', createdAt: 1, origin: 'local' }
  const { calls, client } = fake(json(copied))
  const body = { sourceId: 'm1', text: 'hi', createdAt: 1, origin: 'local' as const }
  expect(await client.copy('AT', 'a-m', body)).toEqual(copied)
  expect(calls).toEqual([{ url: 'https://server.test/agents/a-m/copies', method: 'POST', auth: 'Bearer AT', body }])
})

test('copy gives up on a server that does not answer, like progress', async () => {
  let signal: AbortSignal | undefined
  const client = new ServerClient('https://server.test', (async (_u: string, init: RequestInit) => {
    signal = init.signal ?? undefined
    return Response.json({ id: 'c1', text: 'hi', status: 'running', createdAt: 1 })
  }) as unknown as typeof fetch)
  await client.copy('AT', 'a-m', { sourceId: 'm1', text: 'hi', createdAt: 1, origin: 'local' })
  expect(signal).toBeInstanceOf(AbortSignal)
})

test('a failed fetch names the server and the cause, not only "fetch failed"', async () => {
  const cause = Object.assign(new Error('getaddrinfo ENOTFOUND my.volo.science'), { code: 'ENOTFOUND' })
  const client = new ServerClient('https://my.volo.science', (async () => {
    throw new TypeError('fetch failed', { cause })
  }) as unknown as typeof fetch)
  const err = await client.startLogin().catch((e: unknown) => e) as Error
  expect(err).toBeInstanceOf(Error)
  expect(err).not.toBeInstanceOf(ServerError)
  expect(err.message).toBe('Could not reach https://my.volo.science/auth/device: getaddrinfo ENOTFOUND my.volo.science')
})

test('an untrusted certificate says how to trust the root of a proxy that inspects HTTPS', async () => {
  const cause = Object.assign(new Error('self-signed certificate in certificate chain'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' })
  const client = new ServerClient('https://my.volo.science', (async () => {
    throw new TypeError('fetch failed', { cause })
  }) as unknown as typeof fetch)
  const err = await client.startLogin().catch((e: unknown) => e) as Error
  expect(err.message).toBe('Could not reach https://my.volo.science/auth/device: SELF_SIGNED_CERT_IN_CHAIN self-signed certificate in certificate chain. ' +
    'If a proxy inspects HTTPS, set NODE_EXTRA_CA_CERTS to its root certificate (a .pem file).')
})

test('a timed-out fetch names the server', async () => {
  const client = new ServerClient('https://my.volo.science', (async () => {
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
  }) as unknown as typeof fetch)
  const err = await client.startLogin().catch((e: unknown) => e) as Error
  expect(err.message).toBe('Could not reach https://my.volo.science/auth/device: The operation was aborted due to timeout')
})

test('chat issues a sign-in link with the owner token', async () => {
  const { calls, client } = fake(json({ url: 'https://server.test/signin/C' }))
  expect(await client.chat('OT')).toEqual({ url: 'https://server.test/signin/C' })
  expect(calls.map((c) => [c.method, c.url, c.auth])).toEqual([['POST', 'https://server.test/signin', 'Bearer OT']])
})
