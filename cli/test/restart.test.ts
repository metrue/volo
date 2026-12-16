import { spawn, type ChildProcess } from 'node:child_process'
import { afterEach, expect, test } from 'vitest'
import type { Io } from '../src/commands/command.js'
import { again, restart, type Older } from '../src/commands/restart.js'
import { VERSION } from '../src/version.js'

const older = (command: string, more: Partial<Older> = {}): Older => ({ pid: 1, version: '0.15.0', written: 0, command, ...more })
const folder = () => '/work/app'

// The command lines of metrue/volo#190, as ps showed them.
test.each([
  ['node /Users/m/.local/bin/volo up --harness pi --name hygen --permissions full',
    ['pi', '--name', 'hygen', '--cwd', '/work/app', '--no-open']],
  ['/Users/m/.nvm/versions/node/v24.22.3/bin/node /Users/m/.local/share/volo/versions/0.15.0/dist/cli.js up pi --permissions full --name eval-kids-homework',
    ['pi', '--name', 'eval-kids-homework', '--cwd', '/work/app', '--no-open']],
  ['node /Users/m/.local/bin/volo up --harness agent --permissions full --name perf-eval',
    ['cursor-agent --force --sandbox disabled', '--name', 'perf-eval', '--cwd', '/work/app', '--no-open']],
  ['node /bin/volo up claude --permissions full --machine air --turn-timeout 30 -d',
    ['claude --dangerously-skip-permissions', '--machine', 'air', '--turn-timeout', '30', '--cwd', '/work/app', '--no-open']],
  ['node /bin/volo up codex --permissions full --cwd ../api',
    ['codex --dangerously-bypass-approvals-and-sandbox', '--cwd', '/work/api', '--no-open']],
])('a worker from when volo set permissions starts again with what "full" gave its harness: %s', (command, argv) => {
  expect(again(older(command), folder)).toMatchObject({ argv })
})

test.each([
  ['node /bin/volo up claude --name api', 'it ran with --permissions read-only, which volo no longer sets', '0.15.0'],
  ['node /bin/volo up claude --permissions edit', 'it ran with --permissions edit, which volo no longer sets', '0.15.0'],
  ['node /bin/volo --name api claude --model opus', 'it is not a "volo up": a session opened in a terminal is quit and opened again there', '0.36.0'],
])('a worker volo cannot start again as it was says why: %s', (command, why, version) => {
  expect(again(older(command, { version }), folder)).toEqual({ why })
})

test('a worker since the harness command keeps it, read from its command line with the volo options taken out', () => {
  expect(again(older('node /bin/volo up claude --model opus --name api --new --no-open --effort high', { version: '0.30.0' }), folder))
    .toEqual({ label: 'api', argv: ['claude --model opus --effort high', '--name', 'api', '--cwd', '/work/app', '--no-open'] })
})

test('a worker that recorded how it was started is started from that, quotes and all', () => {
  const w = older('node /bin/volo up claude', { version: '0.37.0', cwd: '/srv/site',
    argv: ['claude --append-system-prompt "be brief"', '--name', 'site', '--new', '--turn-timeout', '45'] })
  expect(again(w, () => undefined)).toEqual({ label: 'site',
    argv: ['claude --append-system-prompt "be brief"', '--name', 'site', '--turn-timeout', '45', '--cwd', '/srv/site', '--no-open'] })
})

test('a worker whose folder cannot be found is not guessed at', () => {
  expect(again(older('node /bin/volo up pi --permissions full'), () => undefined)).toEqual({ why: 'the folder it runs in is not known' })
})

const children: ChildProcess[] = []
afterEach(() => { for (const c of children.splice(0)) c.kill('SIGKILL') })
function worker(command: string): Older {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)'], { stdio: 'ignore' })
  children.push(child)
  return older(command, { pid: child.pid! })
}
const io: Io = { stdout: () => {}, stderr: () => {}, isTTY: false, env: {} }
const gone = (pid: number) => { try { process.kill(pid, 0); return false } catch { return true } }

test('older workers are stopped together, the older server is waited for, and each is started again', async () => {
  const a = worker('node /bin/volo up pi --permissions full --name a'), b = worker('node /bin/volo up --harness agent --permissions full --name b')
  const started: string[][] = [], order: string[] = []
  const outcome = await restart(io, [a, b], { folder, inTurn: () => false,
    serverStopped: async () => { order.push(`server, with workers gone: ${gone(a.pid) && gone(b.pid)}`); return true },
    start: async (argv) => { order.push('start'); started.push(argv); return 0 } })
  expect(outcome).toEqual({ done: `started again with volo ${VERSION}, in the background: a, b` })
  expect(order).toEqual(['server, with workers gone: true', 'start', 'start'])
  expect(started.map((s) => s[0])).toEqual(['pi', 'cursor-agent --force --sandbox disabled'])
})

test('with one worker in a turn, or one volo cannot start again, none is stopped', async () => {
  const a = worker('node /bin/volo up pi --permissions full --name a'), b = worker('node /bin/volo up claude --name b')
  const never = { folder, serverStopped: async () => true, start: async () => { throw new Error('started') } }
  expect(await restart(io, [a], { ...never, inTurn: () => true })).toMatchObject({
    problem: `workers of an older volo are in a turn, so none was restarted (pids ${a.pid})`, fix: 'Run "volo doctor --fix" again when they are done.' })
  expect(await restart(io, [a, b], { ...never, inTurn: () => false })).toMatchObject({
    problem: `workers of an older volo were not restarted:\n    pid ${b.pid}: it ran with --permissions read-only, which volo no longer sets` })
  expect(gone(a.pid) || gone(b.pid)).toBe(false)
})

test('an older server that stays, or an agent that does not start, leaves the commands to run by hand', async () => {
  const a = worker('node /bin/volo up pi --permissions full --name a')
  expect(await restart(io, [a], { folder, inTurn: () => false, serverStopped: async () => false, start: async () => 0 })).toEqual({
    problem: 'the older local server still runs, with its workers stopped',
    fix: 'Stop it where it runs ("volo serve"). Start them with:\n    volo up pi --name a --cwd /work/app --no-open' })
  const b = worker('node /bin/volo up pi --permissions full --name b')
  const failed = await restart(io, [b], { folder, inTurn: () => false, serverStopped: async () => true,
    start: async (_, quiet) => { quiet.stderr('"pi" is not on PATH\n'); return 1 } })
  expect(failed.problem).toBe(`agents did not start again with volo ${VERSION}:\n    volo up pi --name b --cwd /work/app --no-open\n      "pi" is not on PATH`)
})
