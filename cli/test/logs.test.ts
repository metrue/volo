import { appendFileSync, closeSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { main } from '../src/cli.js'
import type { Io } from '../src/commands/command.js'
import { logFile } from '../src/commands/detach.js'
import { follow } from '../src/commands/logs.js'
import { writeAgent } from '../src/state/agents.js'

let home: string, work: string
const before = process.cwd()
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'volo-logs-')))
  process.env.VOLO_HOME = home
  work = join(home, 'work')
  mkdirSync(work)
  mkdirSync(join(home, 'logs'))
  process.chdir(work)
})
afterEach(() => {
  process.chdir(before)
  delete process.env.VOLO_HOME
  rmSync(home, { recursive: true, force: true })
})

// An agent saved for a folder as "volo up" saves one, with the log its background worker wrote.
function agent(name: string, cwd: string, log?: string) {
  writeAgent({ id: `${name}-air`, address: `${name}@air`, harness: 'claude', started: true, cwd, links: {} })
  if (log !== undefined) writeFileSync(logFile(`${name}-air`), log)
}

async function run(...argv: string[]) {
  const out: string[] = [], err: string[] = []
  const io: Io = { stdout: (s) => out.push(s), stderr: (s) => err.push(s), isTTY: false, env: process.env }
  return { code: await main(['logs', ...argv], io), out: out.join(''), err: err.join('') }
}

const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}\n`).join('')

test('logs prints the last 50 lines of this folder\'s agent, or as many as -n says', async () => {
  agent('api', work, numbered(60))
  expect(await run()).toEqual({ code: 0, out: numbered(60).split('\n').slice(10).join('\n'), err: '' })
  expect((await run('-n', '2')).out).toBe('line 59\nline 60\n')
  expect((await run('-n', '0')).out).toBe('')
  expect((await run('-n', '500')).out).toBe(numbered(60))
})

test('logs reads a long log from its end, and keeps a last line that is still being written', async () => {
  const long = '→ Read a file with a long name, 文件\n'.repeat(9000)
  agent('api', work, `${long}half a li`)
  expect((await run('-n', '3')).out).toBe('→ Read a file with a long name, 文件\n'.repeat(2) + 'half a li')
  expect((await run('-n', '9500')).out).toBe(`${long}half a li`)
})

test('logs with an address prints that agent\'s log from any folder', async () => {
  agent('web', join(home, 'elsewhere'), 'web started\n')
  expect(await run('web@air')).toEqual({ code: 0, out: 'web started\n', err: '' })
})

test('logs says what to run when the folder has no agent, several, or one that never ran in the background', async () => {
  expect(await run()).toEqual({ code: 1, out: '', err: 'No agent was started in this folder; "volo logs <name@machine>" shows another one\'s log.\n' })
  agent('api', work)
  expect((await run()).err).toBe('api@air has no log on this machine. An agent writes one when "volo up" runs it in the background; with --watch its steps are in that terminal.\n')
  agent('docs', work, 'docs started\n')
  expect((await run()).err).toBe('This folder has 2 agents: api@air, docs@air. Run "volo logs <name@machine>" for one of them.\n')
  expect((await run('docs@air')).out).toBe('docs started\n')
})

test('logs refuses a second address and a -n that is not a number of lines', async () => {
  for (const argv of [['a@air', 'b@air'], ['-n', 'many'], ['-n', '-1'], ['nomachine']]) expect((await run(...argv)).code).toBe(2)
})

test('following prints what the agent adds, as it adds it, until it is stopped', async () => {
  agent('api', work, 'old\n')
  const path = logFile('api-air'), fd = openSync(path, 'r'), out: string[] = [], stop = new AbortController()
  const added = ['→ Bash npm test\n', 'done\n']
  const io: Io = { stdout: (s) => out.push(s), stderr: () => {}, isTTY: false, env: process.env,
    sleep: async () => { const next = added.shift(); if (next) appendFileSync(path, next); else stop.abort() } }
  try { await follow(fd, 4, io, stop.signal) } finally { closeSync(fd) }
  expect(out).toEqual(['→ Bash npm test\n', 'done\n'])
})
