import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { main } from '../src/cli.js'
import type { Io } from '../src/commands/command.js'
import { writeAgent } from '../src/state/agents.js'

let home: string, work: string, other: string
const started: ChildProcess[] = []
const before = process.cwd()
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'volo-down-')))
  process.env.VOLO_HOME = home
  work = join(home, 'work'); other = join(home, 'other')
  for (const d of [work, other]) mkdirSync(d)
})
afterEach(() => {
  process.chdir(before)
  for (const c of started.splice(0)) c.kill('SIGKILL')
  delete process.env.VOLO_HOME
  rmSync(home, { recursive: true, force: true })
})

const gone = (c: ChildProcess) => c.exitCode !== null || c.signalCode !== null
const exited = (c: ChildProcess) => gone(c) ? Promise.resolve() : new Promise((r) => c.once('exit', r))

// A process that stands in for a worker of this agent, recorded as "volo up" records one, or as a terminal session does.
function worker(name: string, cwd: string, o: { live?: boolean } = {}) {
  const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  started.push(c)
  const id = `${name}-air`
  writeAgent({ id, address: `${name}@air`, harness: o.live ? 'pi' : 'claude', started: true, cwd, links: {}, ...o.live ? { live: true } : {} })
  mkdirSync(join(home, 'relay', 'workers'), { recursive: true })
  writeFileSync(join(home, 'relay', 'workers', String(c.pid)), JSON.stringify({ version: '1.0.0', id, ...o.live ? {} : { argv: ['claude'], cwd } }))
  return c
}

function io() {
  const out: string[] = [], err: string[] = []
  const io: Io = { stdout: (s) => out.push(s), stderr: (s) => err.push(s), isTTY: false, env: process.env, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) }
  return { io, out: () => out.join(''), err: () => err.join('') }
}

test('down takes this folder\'s agents offline and leaves the others running', async () => {
  const here = worker('api', work), there = worker('web', other)
  process.chdir(work)
  const t = io()
  expect(await main(['down'], t.io)).toBe(0)
  expect(t.out()).toBe(`api@air is offline; "volo up" in ${work} brings it back.\n`)
  await exited(here)
  expect(gone(there)).toBe(false)
})

test('down with an address stops that agent, and --all every agent of volo up on this machine', async () => {
  const api = worker('api', work), web = worker('web', other), session = worker('term', work, { live: true })
  const one = io()
  expect(await main(['down', 'web@air'], one.io)).toBe(0)
  expect(one.out()).toBe(`web@air is offline; "volo up" in ${other} brings it back.\n`)
  await exited(web)
  expect(gone(api)).toBe(false)
  const all = io()
  expect(await main(['down', '--all'], all.io)).toBe(0)
  expect(all.out()).toBe(`api@air is offline; "volo up" in ${work} brings it back.\n`)
  expect(gone(session)).toBe(false)
})

test('down leaves a session open in a terminal to its terminal, and says when nothing runs', async () => {
  worker('term', work, { live: true })
  const live = io()
  expect(await main(['down', 'term@air'], live.io)).toBe(1)
  expect(live.err()).toBe('term@air is a session open in a terminal; quit it there.\n')
  process.chdir(other)
  const none = io()
  expect(await main(['down'], none.io)).toBe(0)
  expect(none.out()).toBe('No agent runs in this folder; "volo down <name@machine>" or "volo down --all" stop others.\n')
  const missing = io()
  expect(await main(['down', 'nope@air'], missing.io)).toBe(0)
  expect(missing.out()).toBe('nope@air does not run on this machine.\n')
})

test.each([[['down', 'a@air', '--all']], [['down', 'a@air', 'b@air']]])('%j is a usage error', async (argv) => {
  const t = io()
  expect(await main(argv, t.io)).toBe(2)
  expect(t.err()).toContain('down takes one address, or --all')
})
