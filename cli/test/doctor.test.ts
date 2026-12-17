import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { main } from '../src/cli.js'
import type { Io } from '../src/commands/command.js'
import { ServerError } from '../src/servers/client.js'
import { NOT_RUNNING } from '../src/servers/local.js'
import { writeAgent } from '../src/state/agents.js'
import { writeLogins } from '../src/state/login.js'
import { VERSION } from '../src/version.js'

const REMOTE = 'https://server.test', LOCAL = { url: 'http://localhost:8787', ownerToken: 'LOCAL-OWNER' }
let home: string, bin: string
const children: ChildProcess[] = []
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'volo-doc-')))
  bin = join(home, 'bin')
  mkdirSync(bin)
  process.env.VOLO_HOME = home
  latest(VERSION)
})
afterEach(() => {
  delete process.env.VOLO_HOME
  vi.unstubAllGlobals()
  for (const c of children.splice(0)) c.kill('SIGKILL')
  rmSync(home, { recursive: true, force: true })
})

const latest = (v: string | Error) => vi.stubGlobal('fetch', async () => {
  if (v instanceof Error) throw v
  return new Response(v)
})
const harness = (name: string, script = '') => { writeFileSync(join(bin, name), `#!/bin/sh\n${script}`); chmodSync(join(bin, name), 0o755) }
const workers = () => join(home, 'relay', 'workers')
const record = (pid: number, version: string) => { mkdirSync(workers(), { recursive: true }); writeFileSync(join(workers(), String(pid)), version) }

// A process whose command line reads like a worker's: "node <dir>/volo up".
function fakeWorker(): number {
  const script = join(home, 'volo')
  writeFileSync(script, 'setInterval(() => {}, 1e6)')
  const child = spawn(process.execPath, [script, 'up'], { stdio: 'ignore' })
  children.push(child)
  return child.pid!
}

type Server = { version?: string; error?: Error }
async function run(argv: string[], o: { local?: Server; remote?: Server; restart?: Io['restart'] } = {}) {
  let out = ''
  const io: Io = {
    stdout: (s) => { out += s }, stderr: (s) => { out += s }, isTTY: false, env: { PATH: bin },
    localServer: async () => (o.local ? LOCAL : { problem: NOT_RUNNING }),
    restart: o.restart,
    makeClient: (url) => ({
      async status() {
        const r = (url === LOCAL.url ? o.local : o.remote)!
        if (r.error) throw r.error
        return { version: r.version }
      },
    }) as never,
  }
  const code = await main(['doctor', ...argv], io)
  return { code, out }
}

test('a healthy machine passes every check', async () => {
  writeLogins([{ relay: REMOTE, ownerToken: 'O' }])
  writeAgent({ id: 'a-m', address: 'a@m', harness: 'claude', started: false, cwd: home, links: {} })
  harness('claude')
  const { code, out } = await run([], { local: { version: VERSION }, remote: { version: VERSION } })
  expect(out).toBe(`✓ volo ${VERSION}, the latest release\n✓ the local server (${LOCAL.url}) runs ${VERSION}\n` +
    `✓ ${REMOTE} runs ${VERSION}\n✓ a@m (claude)\n`)
  expect(code).toBe(0)
})

test('each server the machine is logged in to is checked', async () => {
  writeLogins([{ relay: REMOTE, ownerToken: 'O' }, { relay: 'https://other.test', ownerToken: 'P' }])
  const { out } = await run([], { local: { version: VERSION }, remote: { version: VERSION } })
  expect(out).toContain(`✓ ${REMOTE} runs ${VERSION}\n✓ https://other.test runs ${VERSION}\n`)
})

test('an older CLI is told to update; an unknown latest release is only noted', async () => {
  latest('99.0.0')
  expect(await run([])).toMatchObject({ code: 1, out: expect.stringContaining(`✗ volo ${VERSION}; 99.0.0 is out\n  Run "volo update"`) })
  latest(new Error('offline'))
  const { code, out } = await run([])
  expect(out).toContain(`- volo ${VERSION}; the latest release is unknown`)
  expect(code).toBe(0)
})

test('--json prints each check with its result and fix, and whether all passed', async () => {
  latest('99.0.0')
  const { code, out } = await run(['--json'])
  const report = JSON.parse(out)
  expect(code).toBe(1)
  expect(report.ok).toBe(false)
  expect(report.checks[0]).toEqual({ result: 'problem', text: `volo ${VERSION}; 99.0.0 is out`, fix: 'Run "volo update".' })
  expect(report.checks.map((c: { result: string }) => c.result)).not.toContain(undefined)
})

test('an older local server and the older workers keeping it running are named, with their pids', async () => {
  const pid = fakeWorker()
  await new Promise((r) => setTimeout(r, 200))
  record(pid, '')
  const { code, out } = await run([], { local: { version: undefined } })
  expect(out).toMatch(new RegExp(`✗ workers of an older volo run here, and keep their own local server running:\\n    pid ${pid} \\(an older volo\\): \\S+ \\S+/volo up`))
  expect(out).toContain('  Run "volo doctor --fix" to start them again with this version; an agent in a turn is left to finish first.\n')
  expect(out).toContain(`✗ the local server (${LOCAL.url}) runs an older volo\n  It stops about 30 s after its last worker`)
  expect(code).toBe(1)
})

test('workers of a newer volo are not started again with this older one', async () => {
  const pid = fakeWorker()
  await new Promise((r) => setTimeout(r, 200))
  record(pid, '99.0.0')
  const { out } = await run(['--fix'], { restart: async () => { throw new Error('restarted') } })
  expect(out).toContain(`✗ workers of a newer volo run here (pids ${pid})\n  Run "volo update".\n`)
})

test('--fix starts the older workers again, and the checks after it see what that left', async () => {
  const pid = fakeWorker()
  await new Promise((r) => setTimeout(r, 200))
  record(pid, '0.0.1')
  const relay: Server = { version: '0.0.1' }
  const fixed = await run(['--fix'], { local: relay, restart: async (_, older) => {
    expect(older).toMatchObject([{ pid, version: '0.0.1', command: expect.stringMatching(/volo up$/) }])
    relay.version = VERSION
    return { done: `started again with volo ${VERSION}, in the background: api` }
  } })
  expect(fixed.out).toContain(`✓ started again with volo ${VERSION}, in the background: api\n✓ the local server (${LOCAL.url}) runs ${VERSION}\n`)
  expect(fixed.code).toBe(0)
  const refused = await run(['--fix'], { local: relay, restart: async () => ({ problem: 'workers of an older volo are in a turn, so none was restarted (pids 7)', fix: 'Run "volo doctor --fix" again when they are done.' }) })
  expect(refused.out).toContain('✗ workers of an older volo are in a turn, so none was restarted (pids 7)\n  Run "volo doctor --fix" again when they are done.\n')
  expect(refused.code).toBe(1)
})

test('a record that outlived its worker is reported, and --fix removes only such records', async () => {
  const worker = fakeWorker()
  await new Promise((r) => setTimeout(r, 200))
  record(worker, VERSION)
  // The pid now belongs to a process that started after the record was written, as when the system reuses a pid.
  record(process.pid, VERSION)
  utimesSync(join(workers(), String(process.pid)), new Date(2000, 0), new Date(2000, 0))
  const dead = spawnSync('true').pid!
  record(dead, VERSION)
  expect((await run([])).out).toContain(`✗ the records of workers that no longer run (pids ${[process.pid, dead].sort((x, y) => x - y).join(', ')}) ` +
    'keep the local server running\n  Run "volo doctor --fix" to remove them.')
  const fixed = await run(['--fix'])
  expect(fixed.out).toContain('✓ removed the records of workers that no longer run')
  expect(fixed.code).toBe(0)
  expect(existsSync(join(workers(), String(process.pid)))).toBe(false)
  expect(existsSync(join(workers(), String(dead)))).toBe(false)
  expect(existsSync(join(workers(), String(worker)))).toBe(true)
})

test.each([
  [{ version: '0.0.1' }, `✗ ${REMOTE} runs an older volo (0.0.1)\n  Restart it with this version.`],
  [{ error: new ServerError(401) }, `✗ ${REMOTE} rejects the login saved here\n  Run "volo login --host ${REMOTE}" again.`],
  [{ error: new ServerError(503) }, `✗ ${REMOTE} is over its Cloudflare free-tier limit until 00:00 UTC`],
  [{ error: new Error('fetch failed') }, `✗ ${REMOTE} does not answer: fetch failed`],
])('the remote server: %o', async (remote, line) => {
  writeLogins([{ relay: REMOTE, ownerToken: 'O' }])
  const { code, out } = await run([], { remote })
  expect(out).toContain(line)
  expect(code).toBe(1)
})

test('an agent whose harness is missing or whose folder is gone is named', async () => {
  writeAgent({ id: 'c-m', address: 'c@m', harness: 'codex', started: false, cwd: join(home, 'gone'), links: {} })
  writeAgent({ id: 'f-m', address: 'f@m', harness: 'codex', started: false, cwd: home, links: {} })
  harness('codex')
  const { code, out } = await run([])
  expect(out).toContain(`✗ c@m: its folder ${join(home, 'gone')} is gone\n`)
  expect(out).toContain('✓ f@m (codex)')
  rmSync(join(bin, 'codex'))
  expect((await run([])).out).toContain('✗ f@m: "codex" is not on PATH')
  expect(code).toBe(1)
})

test('an agent whose harness says it is not logged in is named, with the command that logs it in, asked once a harness', async () => {
  for (const id of ['a', 'b']) writeAgent({ id: `${id}-m`, address: `${id}@m`, harness: 'codex', started: false, cwd: home, links: {} })
  harness('codex', `echo "$@" >> ${join(home, 'asked')}\n[ "$1 $2" = "login status" ] && echo "Not logged in" >&2\n`)
  const { code, out } = await run([])
  expect(out).toContain('✗ a@m: Codex is not logged in, so its agents cannot answer yet. Log it in with: codex login\n')
  expect(out).toContain('✗ b@m: Codex is not logged in')
  expect(readFileSync(join(home, 'asked'), 'utf8')).toBe('login status\n')
  expect(code).toBe(1)
})
