import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { getAdapter, loginNeeded, type Adapter } from '../adapters/index.js'
import { fetchTrusting, ServerError } from '../servers/client.js'
import { forgetWorker, NOT_RUNNING, workerRecords } from '../servers/local.js'
import { listAgents } from '../state/agents.js'
import { isCloud, loginCommand, serverName, remoteLogin } from '../state/login.js'
import { newer, VERSION } from '../version.js'
import { downloads, localServer, newClient, onPath, parseOptions, printJson, type Io } from './command.js'
import { restart, type Older } from './restart.js'

type Line = { result: 'ok' | 'problem' | 'note'; text: string; fix?: string }
const ok = (text: string): Line => ({ result: 'ok', text })
const problem = (text: string, fix?: string): Line => ({ result: 'problem', text, fix })
const note = (text: string): Line => ({ result: 'note', text })
const MARKS = { ok: '✓', problem: '✗', note: '-' }

export async function doctor(argv: string[], io: Io): Promise<number> {
  const { values } = parseOptions(argv, { fix: { type: 'boolean' }, json: { type: 'boolean' } })
  const login = remoteLogin(io.env)
  // First, so the checks after it see what a fix left.
  const workers = await checkWorkers(io, values.fix ?? false)
  const [version, local, remote, agents] = await Promise.all([checkVersion(io), checkLocalServer(io),
    login ? checkServer(io, serverName(login.relay, io.env), login.relay, login.ownerToken, isCloud(login.relay, io.env)
      ? 'It is updated with each release; try again in a few minutes.' : 'Restart it with this version.')
      : note('not logged in to a remote server'), checkAgents(io)])
  const lines = [...version, ...workers, local, remote, ...agents]
  const failed = lines.some((l) => l.result === 'problem')
  if (values.json) printJson(io, { ok: !failed, checks: lines })
  else for (const l of lines) io.stdout(`${MARKS[l.result]} ${l.text}\n${l.fix ? `  ${l.fix}\n` : ''}`)
  return failed ? 1 : 0
}

async function checkVersion(io: Io): Promise<Line[]> {
  const url = `${downloads(io)}/releases/latest`
  let latest: string
  try {
    const res = await fetchTrusting(url, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new Error(`${res.status}`)
    latest = (await res.text()).trim()
  } catch (e) {
    return [note(`volo ${VERSION}; the latest release is unknown (${url}: ${(e as Error).message})`)]
  }
  return [newer(latest, VERSION)
    ? problem(`volo ${VERSION}; ${latest} is out`, 'Run "volo update".')
    : ok(`volo ${VERSION}, the latest release`)]
}

// The server counts every record whose pid is alive, so a record outliving its worker, once the system gives the pid to
// another process, keeps an idle server running: that process started after the record was written.
async function checkWorkers(io: Io, fix: boolean): Promise<Line[]> {
  const records = workerRecords().sort((a, b) => a.pid - b.pid), running = processes(records.map((r) => r.pid))
  if (!running) return [note('could not list processes with ps, so the worker records were not checked')]
  const older: Older[] = [], newerOnes: number[] = [], stale: number[] = []
  for (const r of records) {
    const p = running.get(r.pid)
    if (!p || p.started > r.written + 1000) stale.push(r.pid)
    else if (r.version && newer(r.version, VERSION)) newerOnes.push(r.pid)
    else if (r.version !== VERSION) older.push({ ...r, command: p.command })
  }
  const lines: Line[] = []
  if (stale.length && fix) {
    for (const pid of stale) forgetWorker(pid)
    lines.push(ok(`removed the records of workers that no longer run (pids ${stale.join(', ')})`))
  } else if (stale.length) {
    lines.push(problem(`the records of workers that no longer run (pids ${stale.join(', ')}) keep the local server running`,
      'Run "volo doctor --fix" to remove them.'))
  }
  if (newerOnes.length) lines.push(problem(`workers of a newer volo run here (pids ${newerOnes.join(', ')})`, 'Run "volo update".'))
  if (older.length && fix) {
    const { done, problem: why, fix: how } = await (io.restart ?? restart)(io, older, { serverStopped: () => olderServerStopped(io) })
    lines.push(done ? ok(done) : problem(why!, how))
  } else if (older.length) {
    const named = older.map((w) => `pid ${w.pid} (${w.version ? `volo ${w.version}` : 'an older volo'}): ${w.command}`)
    lines.push(problem(`workers of an older volo run here, and keep their own local server running:\n    ${named.join('\n    ')}`,
      'Run "volo doctor --fix" to start them again with this version; an agent in a turn is left to finish first.'))
  }
  return lines
}

// A local server started for workers stops about 30 s after the last of them.
async function olderServerStopped(io: Io): Promise<boolean> {
  const sleep = io.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  for (const end = Date.now() + 60_000; ; await sleep(1000)) {
    const local = await localServer(io, false)
    if ('problem' in local) return true
    const version = await newClient(io, local.relay).status(local.ownerToken, AbortSignal.timeout(5000)).then((s) => s.version, () => undefined)
    if (version === VERSION) return true
    if (Date.now() >= end) return false
  }
}

// When each process started, and its command line; none when ps fails (it exits 1, silently, when none of them runs).
function processes(pids: number[]): Map<number, { started: number; command: string }> | undefined {
  const found = new Map<number, { started: number; command: string }>()
  if (!pids.length) return found
  const ps = spawnSync('ps', ['-o', 'pid=,lstart=,command=', '-p', pids.join(',')], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } })
  if (ps.error || ps.stderr.trim()) return undefined
  for (const line of ps.stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\w{3} \w{3} [ \d]\d \d\d:\d\d:\d\d \d{4})\s+(.*)$/.exec(line)
    if (m) found.set(Number(m[1]), { started: Date.parse(m[2]), command: m[3] })
  }
  return found
}

async function checkLocalServer(io: Io): Promise<Line> {
  const local = await localServer(io, false)
  if (!('problem' in local)) {
    return checkServer(io, `the local server (${local.relay})`, local.relay, local.ownerToken,
      'It stops about 30 s after its last worker; one started with "volo serve" stops with Ctrl-C where it runs.')
  }
  return local.problem === NOT_RUNNING ? note('the local server is off; it runs while an agent runs here')
    : problem(`local server: ${local.problem}`)
}

async function checkServer(io: Io, name: string, relay: string, owner: string, older: string): Promise<Line> {
  let version: string | undefined
  try { version = (await newClient(io, relay).status(owner, AbortSignal.timeout(10_000))).version } catch (e) {
    return !(e instanceof ServerError) ? problem(`${name} does not answer: ${(e as Error).message}`)
      : e.status === 401 ? problem(`${name} rejects the login saved here`, `Run "${loginCommand(relay, io.env)}" again.`)
      : e.status === 503 ? problem(`${name} is over its Cloudflare free-tier limit until 00:00 UTC`, 'Its agents are unreachable until then.')
      : problem(`${name} answers ${e.message}`)
  }
  return version === VERSION ? ok(`${name} runs ${VERSION}`)
    : !version || newer(VERSION, version) ? problem(`${name} runs an older volo${version ? ` (${version})` : ''}`, older)
    : newer(version, VERSION) ? problem(`${name} runs volo ${version}, newer than this CLI`, 'Run "volo update".')
    : note(`${name} runs a ${version} build`)
}

async function checkAgents(io: Io): Promise<Line[]> {
  const agents = listAgents()
  if (!agents.length) return [note('no agents on this machine yet; start one with "volo up <claude|codex|pi|cursor>"')]
  const logins = new Map<string, Promise<string | null>>()
  return Promise.all(agents.map(async (a) => {
    let adapter: Adapter
    try { adapter = getAdapter(a.harness) } catch { return problem(`${a.address}: unknown harness ${a.harness}`) }
    const issues: string[] = []
    if (!onPath(adapter.command, io.env.PATH)) issues.push(`"${adapter.command}" is not on PATH`)
    else {
      if (!logins.has(a.harness)) logins.set(a.harness, loginNeeded(adapter, io.env, process.cwd()))
      const advice = await logins.get(a.harness)!
      if (advice) issues.push(advice)
    }
    if (a.cwd && !isDirectory(a.cwd)) issues.push(`its folder ${a.cwd} is gone`)
    return issues.length ? problem(`${a.address}: ${issues.join('; ')}`) : ok(`${a.address} (${a.harness})`)
  }))
}

const isDirectory = (path: string) => { try { return statSync(path).isDirectory() } catch { return false } }
