import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { claude } from '../src/adapters/claude.js'
import { cursor } from '../src/adapters/cursor.js'
import { pi } from '../src/adapters/pi.js'
import { harnessAt, readSettings, scan, sessionName, voloOptions, withHooks } from '../src/commands/live.js'
import { asName, liveNameFor } from '../src/commands/names.js'
import { lockAgent, writeAgent } from '../src/state/agents.js'

let home: string
beforeEach(() => { process.env.VOLO_HOME = home = realpathSync(mkdtempSync(join(tmpdir(), 'volo-l-'))) })
afterEach(() => { delete process.env.VOLO_HOME; rmSync(home, { recursive: true, force: true }) })

test.each([
  [['claude'], 0],
  [['claude', '--name', 'x'], 0],
  [['--name', 'mile', 'claude', '--model', 'opus'], 2],
  [['--name=mile', '--machine', 'mbp', '--messages-only', 'claude'], 4],
  [['--name', 'claude', 'claude'], 2],
  [['--messages-only', 'pi', '--model', 'deepseek-v4-pro'], 1],
  [['--name', 'api', 'cursor', '--mode', 'plan'], 2],
  [['up', 'claude'], -1],
  [['--new', 'claude'], -1],
  [['--name'], -1],
  [['codex'], 0],
  [['--channel', 'slack=http://bot:8787', 'codex'], 2],
])('the harness word of %j is at %i', (argv, at) => { expect(harnessAt(argv)).toBe(at) })

test.each([
  [['-p', 'hi'], undefined],
  [['--model', 'opus', '--print'], undefined],
  [['--output-format=json'], undefined],
  [['--version'], undefined],
  [['--bg'], undefined],
  [['--cloud', 'fix the bug'], undefined],
  [['--teleport'], { rest: ['--teleport'] }],
  [['mcp', 'list'], undefined],
  [['--model', 'opus', 'update'], undefined],
  [['fix the bug', 'update'], { rest: ['fix the bug', 'update'] }],
  [['--model', 'mcp'], { rest: ['--model', 'mcp'] }],
  [['--', 'mcp'], { rest: ['--', 'mcp'] }],
  [['-c', '--settings', 'a.json', '--model', 'opus', '--settings={"x":1}'], { merged: '{"x":1}', rest: ['-c', '--model', 'opus'] }],
])('volo reads claude %j as %j', (options, seen) => { expect(scan(claude, options, '--settings')).toEqual(seen) })

test.each([
  [['-p', 'hi'], undefined],
  [['--mode', 'rpc'], undefined],
  [['--list-models'], undefined],
  [['install', 'npm:x'], undefined],
  [['--model', 'list'], { rest: ['--model', 'list'] }],
  [['-c', 'fix the bug', 'update'], { rest: ['-c', 'fix the bug', 'update'] }],
])('volo reads pi %j as %j', (options, seen) => { expect(scan(pi, options)).toEqual(seen) })

test.each([
  [['-p', 'hi'], undefined],
  [['--print', '--output-format', 'json'], undefined],
  [['--list-models'], undefined],
  [['status'], undefined],
  [['mcp', 'list'], undefined],
  [['--model', 'auto', 'update'], undefined],
  [['--trust', '--mode', 'plan'], { rest: ['--trust', '--mode', 'plan'] }],
  [['--resume', 'abc'], { rest: ['--resume', 'abc'] }],
  [['ls'], { rest: ['ls'] }],
  [['fix the bug'], { rest: ['fix the bug'] }],
])('volo reads cursor-agent %j as %j', (options, seen) => { expect(scan(cursor, options)).toEqual(seen) })

test('your settings, as a file or JSON, keep your hooks, with volo\'s after them on each event', () => {
  const file = join(home, 'mine.json'), mine = { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } }
  writeFileSync(file, JSON.stringify(mine))
  const volo = { Stop: [{ hooks: [{ type: 'http', url: 'u' }] }], SessionStart: [{ hooks: [{ type: 'command', command: 'h' }] }] }
  for (const given of [file, JSON.stringify(mine)]) {
    expect(withHooks(readSettings(given), volo)).toEqual({ model: 'opus',
      hooks: { Stop: [...mine.hooks.Stop, ...volo.Stop], SessionStart: volo.SessionStart } })
  }
  expect(withHooks(readSettings(undefined), volo)).toEqual({ hooks: volo })
  expect(() => readSettings(join(home, 'none.json'))).toThrow(/ENOENT/)
  writeFileSync(file, '[1]')
  expect(() => readSettings(file)).toThrow('not a JSON object')
})

const liveAgent = (name: string, cwd: string, daysAgo: number) => {
  writeAgent({ id: `${name}-m`, address: `${name}@m`, harness: 'claude', started: false, cwd, live: true, links: {} })
  const t = new Date(Date.now() - daysAgo * 86_400_000)
  utimesSync(join(home, 'agents', `${name}-m.json`), t, t)
}

test('volo claude takes the folder\'s live claude agent started last that no terminal holds, else a new one named after the folder', () => {
  liveAgent('old', '/work', 3)
  liveAgent('new', '/work', 1)
  liveAgent('elsewhere', '/other', 0)
  writeAgent({ id: 'pi-m', address: 'pi@m', harness: 'pi', started: false, cwd: '/work', live: true, links: {} })
  writeAgent({ id: 'up-m', address: 'up@m', harness: 'claude', started: false, cwd: '/work', links: {} })
  const held: string[] = []
  const take = (name: string) => { const r = lockAgent(`${name}-m`); if (r) held.push(name); return Boolean(r) }
  expect(liveNameFor('claude', 'm', '/work', take)).toBe('new')
  expect(liveNameFor('claude', 'm', '/work', take)).toBe('old')
  expect(liveNameFor('claude', 'm', '/work', take)).toBe('work')
  expect(liveNameFor('claude', 'm', '/work', take)).toBe('work-claude')
  expect(liveNameFor('claude', 'm', '/work', take)).toBe('work-claude-2')
  expect(held).toHaveLength(5)
})

test('a new session takes the folder\'s name, unless an agent of another folder or of volo up has it', () => {
  writeAgent({ id: 'mile-m', address: 'mile@m', harness: 'claude', started: false, cwd: '/elsewhere/mile', links: {} })
  const take = (name: string) => Boolean(lockAgent(`${name}-m`))
  expect(liveNameFor('pi', 'm', '/code/Mile App', take)).toBe('mile-app')
  expect(liveNameFor('pi', 'm', '/code/mile', take)).toBe('mile-pi')
  expect(liveNameFor('pi', 'm', '/code/mile', take)).toBe('mile-pi-2')
  expect(liveNameFor('pi', 'm', '/', take)).toBe('pi')
})

test('an agent\'s lock is held while its process lives, and taken over once that process is gone', async () => {
  const release = lockAgent('a-m')!
  expect(lockAgent('a-m')).toBeUndefined()
  release()
  const gone = spawn(process.execPath, ['-e', ''])
  await new Promise((r) => gone.on('exit', r))
  writeFileSync(join(home, 'agents', 'a-m.lock'), String(gone.pid))
  expect(lockAgent('a-m')).toBeTypeOf('function')
})

test.each([
  [['--name', 'abc', '-c'], 'abc'], [['-n', 'API docs'], 'api-docs'], [['--name=Mile_iOS'], 'mile-ios'], [['-c'], undefined],
  [['--name', '!!!'], undefined], [['--', '--name', 'x'], undefined], [['--name', 'a'.repeat(40)], 'a'.repeat(31)],
  [['-n', 'first', '--name', 'last'], 'last'],
])('the session name in %j names the agent %s', (options, name) => expect(asName(sessionName(options) ?? '')).toBe(name))

test('the name is volo\'s alone for a harness that names no session, as Cursor', () => {
  expect(voloOptions(['--name', 'api', '--mode', 'plan', '-n=x', 'fix it', '--', '--name', 'y'], false))
    .toEqual({ ours: { name: 'x' }, options: ['--mode', 'plan', 'fix it', '--', '--name', 'y'] })
})

test.each([
  [['--messages-only', '-c'], { 'messages-only': true }, ['-c']],
  [['--model', 'x', '--machine', 'air', '--name', 'abc'], { machine: 'air' }, ['--model', 'x', '--name', 'abc']],
  [['--machine=air', '--', '--messages-only'], { machine: 'air' }, ['--', '--messages-only']],
])('volo\'s own options after the harness word are volo\'s: %j', (options, ours, rest) => expect(voloOptions(options)).toEqual({ ours, options: rest }))
