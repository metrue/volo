import { spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { alive, ensureDir, takeLock } from '../state/files.js'
import { chosenPort, localOwnerToken, localServerPort, serverDir, saveServerPort } from '../state/server.js'
import { VERSION } from '../version.js'

// Built into dist/server by scripts/bundle-server.mjs.
export const serverBundle = () => fileURLToPath(new URL('../server/', import.meta.url))

const portFree = (port: number, host = '127.0.0.1') => new Promise<boolean>((resolve) => {
  const server = createServer().once('error', () => resolve(false))
  server.listen(port, host, () => server.close(() => resolve(true)))
})

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer().once('error', reject)
  server.listen(0, '127.0.0.1', () => { const { port } = server.address() as AddressInfo; server.close(() => resolve(port)) })
})

const workersDir = () => join(serverDir(), 'workers')

// The workers that need the local server; a dead worker's record is dropped here, so one stale file does not keep the
// server running.
export const liveWorkers = () => {
  let live = 0
  for (const { pid, local } of workerRecords()) {
    if (!alive(pid)) forgetWorker(pid)
    else if (local !== false) live++
  }
  return live
}

export const runningWorkers = () => workerRecords().filter((w) => alive(w.pid))

// How a worker was started: what "volo up" was given, and where. A newer volo starts it again from this.
export type Started = { argv: string[]; cwd: string }
// local: false for a worker on no server, which needs no local server.
export type WorkerRecord = { pid: number; version: string; written: number; id?: string; local?: false } & Partial<Started>

// The local server runs while any worker on this machine does; each worker records its pid, the agent it serves, its
// version for doctor, and how it was started. A session opened in a terminal records no start: only its owner starts it
// again.
// SIGTERM to each worker, then up to 20 s for them to exit; returns those still running.
export async function stopWorkers<W extends { pid: number }>(workers: W[], wait: (ms: number) => Promise<unknown> = sleep): Promise<W[]> {
  for (const w of workers) try { process.kill(w.pid, 'SIGTERM') } catch { /* already gone */ }
  for (const end = Date.now() + STOP_MS; workers.some((w) => alive(w.pid)) && Date.now() < end;) await wait(200)
  return workers.filter((w) => alive(w.pid))
}
export const STOP_MS = 20_000

export function registerWorker(record?: { id: string; local?: false } & Partial<Started>): () => void {
  ensureDir(serverDir())
  ensureDir(workersDir())
  const file = join(workersDir(), String(process.pid))
  writeFileSync(file, JSON.stringify({ version: VERSION, ...record }), { mode: 0o600 })
  return () => forgetWorker(process.pid)
}

// A worker up to 0.36 recorded its version alone, and one from before doctor nothing; written is when it recorded itself.
export function workerRecords(): WorkerRecord[] {
  let names: string[]
  try { names = readdirSync(workersDir()) } catch { return [] }
  return names.flatMap((name) => {
    const file = join(workersDir(), name)
    try {
      const text = readFileSync(file, 'utf8').trim()
      return [{ pid: Number(name), written: statSync(file).mtimeMs, ...(text.startsWith('{') ? JSON.parse(text) : { version: text }) }]
    } catch { return [] }
  })
}

export const forgetWorker = (pid: number) => rmSync(join(workersDir(), String(pid)), { force: true })

// The local server records its pid while it runs, for uninstall to stop it.
const serverPidFile = () => join(serverDir(), 'pid')

export async function stopLocalServer(wait?: (ms: number) => Promise<unknown>): Promise<boolean> {
  let pid: number
  try { pid = Number(readFileSync(serverPidFile(), 'utf8')) } catch { return true }
  return !pid || !(await stopWorkers([{ pid }], wait)).length
}

// Runs the bundled server on this machine with Miniflare's local runtime (workerd), so no Cloudflare account is involved.
// Its state stays where "wrangler dev --persist-to" kept it, so an earlier local server's agents and messages carry over.
// Miniflare stops workerd and exits on SIGINT, SIGTERM and SIGHUP; a background server also stops once idle.
export async function runLocalServer(o: { bundle: string; port: number; background: boolean; signal?: AbortSignal
  idle?: { checkMs: number; graceMs: number }; onReady: (url: string) => void }): Promise<void> {
  const idle = new AbortController()
  const { checkMs, graceMs } = o.idle ?? { checkMs: 5000, graceMs: 30_000 }
  let idleSince: number | undefined
  const watch = o.background ? setInterval(() => {
    if (liveWorkers()) idleSince = undefined
    else if (Date.now() - (idleSince ??= Date.now()) >= graceMs) idle.abort()
  }, checkMs) : undefined
  try {
    await runServer({ bundle: o.bundle, host: '127.0.0.1', port: o.port, state: join(serverDir(), 'state', 'v3'),
      bindings: { OWNER_TOKEN: localOwnerToken(), LOCAL: '1' }, signal: o.signal ? AbortSignal.any([o.signal, idle.signal]) : idle.signal,
      onReady: () => {
        saveServerPort(o.port)
        writeFileSync(serverPidFile(), String(process.pid), { mode: 0o600 })
        o.onReady(`http://localhost:${o.port}`)
      } })
  } finally {
    clearInterval(watch)
    rmSync(serverPidFile(), { force: true })
  }
}

// Given url, requests carry that origin: the address other machines reach the server at, through a proxy that ends TLS.
export async function runServer(o: { bundle: string; host: string; port: number; url?: string; state: string
  bindings: Record<string, string>; signal?: AbortSignal; onReady: () => void }): Promise<void> {
  const worker = join(o.bundle, 'worker.json')
  if (!existsSync(worker)) throw new Error(`No server bundle in ${o.bundle}; run "npm run build -w cli".`)
  if (!(await portFree(o.port, o.host))) throw new Error(`Port ${o.port} is in use; choose another with --port.`)

  // Loaded here, not at the top: every other command would pay about a second to load it.
  const { convertV4MiniflareOptions, Log, LogLevel, Miniflare } = await import('miniflare')
  // cf: false, or Miniflare would fetch Cloudflare's request.cf and cache it in the folder the server started in.
  const mf = new Miniflare(convertV4MiniflareOptions({ host: o.host, port: o.port, upstream: o.url, log: new Log(LogLevel.WARN), cf: false,
    resourcePersistencePath: o.state, workers: [{ ...JSON.parse(readFileSync(worker, 'utf8')),
      rootPath: o.bundle, modules: true, scriptPath: 'index.js', bindings: o.bindings }] }))
  const stopped = new Promise<void>((resolve) => o.signal?.addEventListener('abort', () => resolve(), { once: true }))
  try {
    await mf.ready
    o.onReady()
    await stopped
  } finally {
    await mf.dispose()
  }
}

export const NOT_RUNNING = 'The local server is not running.'

type Probe = 'ready' | 'absent' | { problem: string }

async function probe(url: string, ownerToken: string, port: number): Promise<Probe> {
  let res: Response
  try {
    res = await fetch(`${url}/agents`, { headers: { Authorization: `Bearer ${ownerToken}` }, signal: AbortSignal.timeout(5000) })
  } catch { return 'absent' }
  const body = await res.text()
  if (res.status === 401) return { problem: `Another volo server, with a different owner token, is running on port ${port}.` }
  try { if (res.status === 200 && Array.isArray(JSON.parse(body))) return 'ready' } catch { /* not a server */ }
  return { problem: `Port ${port} is used by another program.` }
}

// Without start, only finds a server that is already running. A start may return a promise settled when the server exits.
// The port is localServerPort's. When another program holds a port the user did not choose, the server starts on a free
// one instead; the server found is remembered, so every command finds it.
export async function ensureLocalServer(o: { env: NodeJS.ProcessEnv; start?: (port: number) => Promise<unknown> | void
  readyMs?: number }): Promise<{ url: string; ownerToken: string } | { problem: string }> {
  const ownerToken = localOwnerToken(), chosen = Boolean(chosenPort(o.env))
  const lock = join(serverDir(), 'start.lock')
  const deadline = Date.now() + (o.readyMs ?? 90_000)
  let locked = false, starting: number | undefined, exited = false
  try {
    for (;;) {
      // Re-read each time: a server that another caller started on a free port saves that port once ready.
      const port = starting ?? localServerPort(o.env), url = `http://localhost:${port}`
      let state = await probe(url, ownerToken, port)
      if (state === 'absent' && !(await portFree(port))) state = { problem: `Port ${port} is used by another program.` }
      if (state === 'ready') { saveServerPort(port); return { url, ownerToken } }
      // While a server starts, wrangler may answer before the worker is up; only a settled port is a problem.
      const settled = starting === undefined && (locked || !existsSync(lock))
      if (state !== 'absent' && settled && (chosen || !o.start)) return state
      if (!o.start) return { problem: NOT_RUNNING }
      // Probe again once locked: a holder saves its server's port before it lets the lock go.
      // One starter among workers starting together.
      if (!locked && takeLock(lock)) { locked = true; continue }
      if (locked && starting === undefined) {
        starting = state === 'absent' ? port : await freePort()
        void o.start(starting)?.then(() => { exited = true })
      }
      if (exited || Date.now() > deadline) return { problem: `The local server did not start; see ${join(serverDir(), 'relay.log')}.` }
      await sleep(250)
    }
  } finally {
    if (locked) rmSync(lock, { force: true })
  }
}

export function startBackgroundServer(env: NodeJS.ProcessEnv, port: number): Promise<void> {
  ensureDir(serverDir())
  const log = openSync(join(serverDir(), 'relay.log'), 'a', 0o600)
  try {
    const cli = fileURLToPath(new URL('../cli.js', import.meta.url))
    const child = spawn(process.execPath, [cli, 'serve', '--background', '--port', String(port)],
      { detached: true, stdio: ['ignore', log, log], env })
    child.unref()
    return new Promise((resolve) => child.on('exit', () => resolve()))
  } finally { closeSync(log) }
}
