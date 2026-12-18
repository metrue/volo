import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer, type Server } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import { main } from '../src/cli.js'
import type { Io } from '../src/commands/command.js'
import { logins } from '../src/state/login.js'
import { localOwnerToken, localServerUrl, ownerTokenIn, serverDir } from '../src/state/server.js'
import { ensureLocalServer, registerWorker, runLocalServer } from '../src/servers/local.js'

let home: string
// Copied out of the working directory, where an installed CLI's bundle is too.
const bundle = mkdtempSync(join(tmpdir(), 'volo-bundle-'))
cpSync(fileURLToPath(new URL('./fixtures/server-bundle/', import.meta.url)), bundle, { recursive: true })
afterAll(() => rmSync(bundle, { recursive: true, force: true }))
// The server loads miniflare when it first starts, which under load takes most of a test's 5 seconds.
beforeAll(async () => { await import('miniflare') }, 30_000)
const made: string[] = []
const servers: Server[] = []
const tmp = (p: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), p))); made.push(d); return d }
beforeEach(() => { home = tmp('volo-r-'); process.env.VOLO_HOME = home })
afterEach(() => {
  delete process.env.VOLO_HOME
  for (const s of servers.splice(0)) s.close()
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true })
})

function harness() {
  const out: string[] = []
  const err: string[] = []
  const io: Io = { stdout: (s) => out.push(s), stderr: (s) => err.push(s), isTTY: false, env: {}, serverBundle: bundle }
  return { io, out: () => out.join(''), err: () => err.join('') }
}
// Below the ephemeral ranges (Linux 32768+, macOS 49152+): each workerd start takes ephemeral ports of its own,
// and one of them may be the port a test just found free.
async function freePort(): Promise<number> {
  for (;;) {
    const port = 20000 + Math.floor(Math.random() * 12000)
    const free = await new Promise<boolean>((resolve) => {
      const s = createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => s.close(() => resolve(true)))
    })
    if (free) return port
  }
}
const until = async (cond: () => boolean) => { for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setTimeout(r, 25)) }

// "volo serve", or the command args give, on a free port until check is done.
async function withServer(check: (url: string, h: ReturnType<typeof harness>) => void | Promise<void>, port?: number,
  args = ['serve'], env: NodeJS.ProcessEnv = {}) {
  port ??= await freePort()
  const h = harness(), stop = new AbortController()
  h.io.serverStop = stop.signal
  h.io.env = env
  const done = main([...args, '--port', String(port)], h.io)
  await until(() => h.out().includes('Server running') || h.err() !== '')
  expect(h.err()).toBe('')
  await check(`http://localhost:${port}`, h)
  stop.abort()
  expect(await done).toBe(0)
  return h
}

// An in-process stand-in for a running local server, answering GET /agents like the real one.
function serve(port: number, answer: (auth: string | undefined) => { status: number; body: string }, delayMs = 0) {
  const server = createHttpServer((req, res) => {
    const a = answer(req.headers.authorization)
    res.statusCode = a.status
    setTimeout(() => res.end(a.body), delayMs)
  }).listen(port, '127.0.0.1')
  servers.push(server)
  return server
}
const answerFor = (token: string) => (auth: string | undefined) =>
  auth === `Bearer ${token}` ? { status: 200, body: '[]' } : { status: 401, body: '{"error":"unauthorized"}' }

const agentsStatus = (url: string, token: string) =>
  fetch(`${url}/agents`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.status)
const count = (url: string) => fetch(`${url}/count`).then((r) => r.text())
const lanAddress = () => Object.values(networkInterfaces()).flat().find((i) => i?.family === 'IPv4' && !i.internal)?.address

test('serve runs the bundle on 127.0.0.1 only, with the persistent owner token in a 0600 file, and never logs the CLI in', async () => {
  const h = await withServer(async (url) => {
    expect(await agentsStatus(url, localOwnerToken())).toBe(200)
    expect(await agentsStatus(url, 'wrong')).toBe(401)
    const lan = lanAddress()
    if (lan) await expect(fetch(`http://${lan}:${new URL(url).port}/agents`)).rejects.toThrow()
  })
  expect(h.out()).toMatch(/^Server running at http:\/\/localhost:\d+ \(Ctrl-C to stop\)\n$/)
  expect(logins()[0]).toBeUndefined()
  expect((statSync(join(serverDir(), 'owner.env')).mode & 0o777).toString(8)).toBe('600')
})

test('serve runs the bundle on every interface at the address given, keeping its state in --data across restarts, and its owner token there unless VOLO_OWNER_TOKEN gives one', async () => {
  const data = join(tmp('volo-served-'), 'relay'), port = await freePort(), served = ['serve', '--url', 'https://volo.test', '--data', data]
  await withServer(async (url, h) => {
    expect(h.out()).toContain('and the owner token in VOLO_OWNER_TOKEN.\n')
    expect(await agentsStatus(url, 'from-a-secret')).toBe(200)
    expect(await count(url)).toBe('1')
  }, port, served, { VOLO_OWNER_TOKEN: 'from-a-secret' })
  expect(readdirSync(data)).toEqual(['state'])
  expect((statSync(data).mode & 0o777).toString(8)).toBe('700')
  await withServer(async (url, h) => {
    const token = ownerTokenIn(data)
    expect(h.out()).toBe(`Server running at https://volo.test, on port ${port}, keeping its state in ${data} (Ctrl-C to stop).\n` +
      `Log in from each machine with "volo login --host https://volo.test" and the owner token in ${join(data, 'owner.env')}.\n`)
    expect((statSync(join(data, 'owner.env')).mode & 0o777).toString(8)).toBe('600')
    expect(await agentsStatus(url, token)).toBe(200)
    const lan = lanAddress()
    if (lan) expect(await agentsStatus(`http://${lan}:${port}`, token)).toBe(200)
    expect(await fetch(`${url}/url`).then((r) => r.text())).toBe('https://volo.test/url')
    expect(await fetch(`${url}/http`).then((r) => r.text())).toBe('undefined')
    expect(await count(url)).toBe('2')
  }, port, served)
  expect(existsSync(serverDir())).toBe(false)
})

test('serve takes a plain http address with --http, tells the server so, and says to log in with --http', async () => {
  await withServer(async (url, h) => {
    expect(h.out()).toContain('Log in from each machine with "volo login --host http://volo.test --http" and')
    expect(await fetch(`${url}/url`).then((r) => r.text())).toBe('http://volo.test/url')
    expect(await fetch(`${url}/http`).then((r) => r.text())).toBe('1')
  }, undefined, ['serve', '--url', 'http://volo.test', '--http', '--data', join(tmp('volo-served-'), 'relay')])
})

test('serve needs an https address alone and a folder, and starts nothing without them', async () => {
  const data = tmp('volo-served-')
  for (const [args, code, said] of [
    [['--data', data], 2, '--url needs the address other machines reach this server at, like https://volo.example.com\n'],
    [['--url', 'http://volo.test', '--data', data], 1, 'The server URL must use https (plain http only for localhost, 127.0.0.1 or [::1], or with --http on a private network you trust).\n'],
    [['--url', 'https://volo.test/relay', '--data', data], 2, "--url is the server's address alone: https://volo.test\n"],
    [['--url', 'https://volo.test'], 2, "--data needs the folder that keeps the server's agents, messages and owner token\n"],
  ] as const) {
    const h = harness()
    expect(await main(['serve', ...args], h.io)).toBe(code)
    expect(h.err().startsWith(said)).toBe(true)
  }
  expect(readdirSync(data)).toEqual([])
})

test('serve runs the local server, and keeps its owner token and its state across restarts, as relay, its old name, does', async () => {
  const port = await freePort()
  await withServer(async (url) => { expect(await count(url)).toBe('1') }, port, ['relay'])
  const token = localOwnerToken()
  await withServer(async (url) => {
    expect(await count(url)).toBe('2')
    expect(await agentsStatus(url, token)).toBe(200)
  }, port)
  expect(existsSync(join(serverDir(), 'state', 'v3', 'do', 'volo-relay-Counter'))).toBe(true)
})

test('serve refuses a port in use and changes nothing', async () => {
  const busy = createServer().listen(0, '127.0.0.1')
  await new Promise((r) => busy.once('listening', r))
  const h = harness()
  expect(await main(['serve', '--port', String((busy.address() as AddressInfo).port)], h.io)).toBe(1)
  busy.close()
  expect(h.err()).toMatch(/^Port \d+ is in use; choose another with --port\.\n$/)
  expect(existsSync(join(serverDir(), 'state'))).toBe(false)
})

test('serve without a bundle says to build it', async () => {
  const h = harness()
  h.io.serverBundle = tmp('volo-nobundle-')
  expect(await main(['serve'], h.io)).toBe(1)
  expect(h.err()).toBe(`No server bundle in ${h.io.serverBundle}; run "npm run build -w cli".\n`)
})

test('serve rejects a bad --port', async () => {
  const h = harness()
  expect(await main(['serve', '--port', 'x'], h.io)).toBe(2)
  expect(h.err()).toContain('--port must be a port number')
})

test('ensureLocalServer returns the running server when it answers for the local owner token', async () => {
  const port = await freePort()
  serve(port, answerFor(localOwnerToken()))
  let started = 0
  const r = await ensureLocalServer({ env: { VOLO_SERVER_PORT: String(port) }, start: () => { started++ } })
  expect(r).toEqual({ url: `http://localhost:${port}`, ownerToken: localOwnerToken() })
  expect(started).toBe(0)
  expect(localServerUrl({})).toBe(`http://localhost:${port}`)
})

test('ensureLocalServer starts the server once when two callers race', async () => {
  const port = await freePort()
  const env = { VOLO_SERVER_PORT: String(port) }
  let started = 0
  const start = () => { started++; setTimeout(() => serve(port, answerFor(localOwnerToken())), 300) }
  const [a, b] = await Promise.all([ensureLocalServer({ env, start }), ensureLocalServer({ env, start })])
  expect(started).toBe(1)
  expect(a).toEqual(b)
  expect(a).toEqual({ url: `http://localhost:${port}`, ownerToken: localOwnerToken() })
  expect(existsSync(join(serverDir(), 'start.lock'))).toBe(false)
})

test('ensureLocalServer reports another server with a different owner token on its port', async () => {
  const port = await freePort()
  serve(port, answerFor('someone-else'))
  const r = await ensureLocalServer({ env: { VOLO_SERVER_PORT: String(port) }, start: () => { throw new Error('must not start') } })
  expect(r).toEqual({ problem: `Another volo server, with a different owner token, is running on port ${port}.` })
})

test('ensureLocalServer reports a program that is not a server on its port', async () => {
  const port = await freePort()
  serve(port, () => ({ status: 200, body: '<html>' }))
  const r = await ensureLocalServer({ env: { VOLO_SERVER_PORT: String(port) }, start: () => { throw new Error('must not start') } })
  expect(r).toEqual({ problem: `Port ${port} is used by another program.` })
})

test('ensureLocalServer reports a server that does not become ready in time', async () => {
  const port = await freePort()
  const r = await ensureLocalServer({ env: { VOLO_SERVER_PORT: String(port) }, start: () => {}, readyMs: 500 })
  expect(r).toEqual({ problem: `The local server did not start; see ${join(serverDir(), 'relay.log')}.` })
  expect(existsSync(join(serverDir(), 'start.lock'))).toBe(false)
})

test('registerWorker records this process until its remover runs', () => {
  const remove = registerWorker()
  expect(readdirSync(join(serverDir(), 'workers'))).toEqual([String(process.pid)])
  remove()
  expect(readdirSync(join(serverDir(), 'workers'))).toEqual([])
})

test('the background server records its pid while it runs, and stops after the last worker is gone, treating a dead pid as gone', async () => {
  const port = await freePort()
  localOwnerToken()
  mkdirSync(join(serverDir(), 'workers'), { recursive: true })
  writeFileSync(join(serverDir(), 'workers', '999999'), '')
  const remove = registerWorker()
  let stopped = false
  let ready = false
  const done = runLocalServer({ bundle, port, background: true, idle: { checkMs: 50, graceMs: 300 }, onReady: () => { ready = true } })
    .then(() => { stopped = true })
  await until(() => ready)
  expect(readFileSync(join(serverDir(), 'pid'), 'utf8')).toBe(String(process.pid))
  await new Promise((r) => setTimeout(r, 600))
  expect(stopped).toBe(false)
  remove()
  await until(() => stopped)
  expect(stopped).toBe(true)
  await done
  expect(existsSync(join(serverDir(), 'pid'))).toBe(false)
})

test('login to the local server is refused: it needs no login', async () => {
  const h = harness()
  h.io.env = { VOLO_OWNER_TOKEN: 'x' }
  expect(await main(['login', '--host', 'http://localhost:8787'], h.io)).toBe(1)
  expect(h.err()).toBe("http://localhost:8787 is this machine's own server, which needs no login. For a tunnel to another server, " +
    'forward it to a different local port and log in to that one.\n')
  expect(logins()[0]).toBeUndefined()
})

test('the local owner token lives apart from the .env an older "volo relay" deletes when it stops', () => {
  mkdirSync(serverDir(), { recursive: true })
  writeFileSync(join(serverDir(), '.env'), 'OWNER_TOKEN=from-an-older-relay\n')
  expect(localOwnerToken()).not.toBe('from-an-older-relay')
  expect(readFileSync(join(serverDir(), 'owner.env'), 'utf8')).toBe(`OWNER_TOKEN=${localOwnerToken()}\n`)
})

test('ensureLocalServer stops waiting as soon as the server it started exits', async () => {
  const port = await freePort()
  const started = Date.now()
  const r = await ensureLocalServer({ env: { VOLO_SERVER_PORT: String(port) }, start: () => Promise.resolve(), readyMs: 20_000 })
  expect(r).toEqual({ problem: `The local server did not start; see ${join(serverDir(), 'relay.log')}.` })
  expect(Date.now() - started).toBeLessThan(5000)
})

test('a server that becomes ready saves its port, and the CLI looks there when VOLO_SERVER_PORT is not set', async () => {
  const port = await freePort()
  await withServer(() => {
    expect(readFileSync(join(serverDir(), 'port'), 'utf8')).toBe(String(port))
    expect(localServerUrl({})).toBe(`http://localhost:${port}`)
    expect(localServerUrl({ VOLO_SERVER_PORT: '8851' })).toBe('http://localhost:8851')
  }, port)
})

test('ensureLocalServer moves to a free port when another program holds the saved one, and starts the server there', async () => {
  const held = await freePort()
  serve(held, () => ({ status: 200, body: '<html>' }))
  mkdirSync(serverDir(), { recursive: true }); writeFileSync(join(serverDir(), 'port'), String(held))
  const startedOn: number[] = []
  const r = await ensureLocalServer({ env: {}, start: (port) => { startedOn.push(port); serve(port, answerFor(localOwnerToken())) } })
  expect(startedOn).toHaveLength(1)
  expect(startedOn[0]).not.toBe(held)
  expect(r).toEqual({ url: `http://localhost:${startedOn[0]}`, ownerToken: localOwnerToken() })
  expect(localServerUrl({})).toBe(`http://localhost:${startedOn[0]}`)
})

test('a port held by a program that does not answer HTTP is taken: a chosen port reports it and starts nothing', async () => {
  const port = await freePort()
  const tcp = createServer((s) => s.destroy()).listen(port, '127.0.0.1')
  try {
    const r = await ensureLocalServer({ env: { VOLO_SERVER_PORT: String(port) }, start: () => { throw new Error('must not start') } })
    expect(r).toEqual({ problem: `Port ${port} is used by another program.` })
  } finally { tcp.close() }
})

test('the default port moves too when a program that does not answer HTTP holds it', async () => {
  const held = await freePort()
  const tcp = createServer((s) => s.destroy()).listen(held, '127.0.0.1')
  mkdirSync(serverDir(), { recursive: true }); writeFileSync(join(serverDir(), 'port'), String(held))
  try {
    const startedOn: number[] = []
    const r = await ensureLocalServer({ env: {}, start: (port) => { startedOn.push(port); serve(port, answerFor(localOwnerToken())) } })
    expect(startedOn).toHaveLength(1)
    expect(r).toEqual({ url: `http://localhost:${startedOn[0]}`, ownerToken: localOwnerToken() })
  } finally { tcp.close() }
})

test('two workers starting together while another program holds the port start one server, on the same free port', async () => {
  const held = await freePort()
  // Slow to answer, so one worker's probe of it is still out when the other worker's server is ready and its lock freed.
  serve(held, () => ({ status: 200, body: '<html>' }), 400)
  mkdirSync(serverDir(), { recursive: true }); writeFileSync(join(serverDir(), 'port'), String(held))
  const startedOn: number[] = []
  const start = (port: number) => { startedOn.push(port); setTimeout(() => serve(port, answerFor(localOwnerToken())), 300) }
  const [a, b] = await Promise.all([ensureLocalServer({ env: {}, start }), ensureLocalServer({ env: {}, start })])
  expect(startedOn).toHaveLength(1)
  expect(a).toEqual(b)
  expect(a).toEqual({ url: `http://localhost:${startedOn[0]}`, ownerToken: localOwnerToken() })
})
