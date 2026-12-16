import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { onPath } from '../../src/commands/command.js'
import { cli, panes, scratch, until } from './shared.js'

// Pi sessions joined by volo pi, each in a tmux pane: the built CLI, its local server, and real turns on Pi's default
// model (your Pi settings), in a folder of their own, with their sessions saved apart from yours.
const SERVER = `volo-pi-${process.pid}`
const TEST_MS = 10 * 60_000
const live = scratch('pi', TEST_MS), { root, home, env, volo, start, stop } = live
const { tmux, pane, send, log, status, run, type, feed } = panes(live, SERVER)
const WORK = join(root, 'work'), SESSIONS = join(root, 'sessions')

// Starts volo pi in a pane and waits for the session to come online.
async function open(s: string, pi: string[] = []) {
  run(s, WORK, ['pi', '--session-dir', SESSIONS, ...pi])
  expect(await until(async () => /\bonline\b/.test(await status(s)), 180_000), `${pane(s)}\n${log(s)}`).toBe(true)
}

const ready = onPath('tmux', env.PATH) && onPath('pi', env.PATH)

describe.skipIf(!ready)('volo pi', () => {
  beforeAll(async () => {
    mkdirSync(WORK)
    await start()
    tmux('new-session', '-d', '-s', 'keep')
  }, 120_000)
  afterAll(() => {
    try { tmux('kill-server') } catch { /* already gone */ }
    stop()
  })

  test('a message is answered in the session with its steps, a turn typed there is copied to the chat, and Esc stops a message', async () => {
    await open('pia')
    expect(await send('pia', 'Run the shell command ls twice, one call at a time, then reply with just the word: listed'))
      .toMatchObject({ status: 0, stdout: 'listed' })
    expect(log('pia').match(/→ bash ls/g)).toHaveLength(2)
    await type('pia', 'Reply with just the word: typed')
    expect(await until(async () => (await feed('pia')).some((m) => m.origin === 'terminal' && /typed/.test(m.reply ?? '')), 120_000)).toBe(true)
    const rows = await feed('pia')
    expect(rows[0]).toMatchObject({ origin: 'line', text: 'new Pi session', status: 'done' })
    expect(rows.find((m) => m.origin === 'terminal')).toMatchObject({ text: 'Reply with just the word: typed', status: 'done' })

    const sleeping = send('pia', 'Run the shell command `sleep 30` with bash, then reply with just the word: woke')
    expect(await until(() => /→ bash sleep 30/.test(log('pia')), 60_000), log('pia')).toBe(true)
    tmux('send-keys', '-t', 'pia', 'Escape')
    expect(await sleeping).toMatchObject({ status: 1, stderr: 'stopped in the terminal' })
  }, TEST_MS)

  test('/reload joins the session again as it was, and /new starts a new one, marked in the chat; both take messages', async () => {
    await type('pia', '/reload')
    expect(await send('pia', 'Leave the command I stopped; do not run it again. Reply with just the word: again')).toMatchObject({ status: 0, stdout: 'again' })
    expect((await feed('pia')).filter((m) => m.origin === 'line')).toHaveLength(1)
    await type('pia', '/new')
    expect(await until(async () => (await feed('pia')).filter((m) => m.origin === 'line').length === 2, 60_000)).toBe(true)
    expect(await send('pia', 'Reply with just the word: fresh')).toMatchObject({ status: 0, stdout: 'fresh' })
  }, TEST_MS)

  test('quitting ends volo pi with pi\'s exit code, and the chat shows the session closed', async () => {
    await type('pia', '/quit')
    expect(await until(() => /EXIT=0/.test(pane('pia')), 30_000), pane('pia')).toBe(true)
    expect(await until(async () => /\bclosed\b/.test(await status('pia')), 30_000)).toBe(true)
  }, TEST_MS)

  test('a turn that fails fails its message with the provider\'s error', async () => {
    await open('pib', ['--provider', 'deepseek', '--model', 'nonexistent-xyz'])
    const r = await send('pib', 'Reply with just the word: ok')
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/nonexistent-xyz/)
  }, TEST_MS)

  test('pi ends with its launcher: after kill -9 of volo pi, no session is left running', async () => {
    // Pi sets its own process title, so it is found as the child of volo pi.
    const launcher = Number(execFileSync('pgrep', ['-f', `${cli} --name pib`], { encoding: 'utf8' }))
    const pi = Number(execFileSync('pgrep', ['-P', String(launcher)], { encoding: 'utf8' }))
    process.kill(launcher, 'SIGKILL')
    const running = () => { try { process.kill(pi, 0); return true } catch { return false } }
    expect(await until(() => !running(), 30_000), pane('pib')).toBe(true)
    expect(await until(async () => !/\bonline\b/.test(await status('pib')), 60_000)).toBe(true)
  }, TEST_MS)

  test('with options that open no session here, pi runs untouched and volo joins nothing', async () => {
    expect((await volo('--name', 'pic', '--machine', 'live', 'pi', '--version')).stdout).toMatch(/^\d+\.\d+\.\d+$/)
    expect(existsSync(join(home, 'agents', 'pic-live.json'))).toBe(false)
  }, TEST_MS)
})
