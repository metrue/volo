import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { onPath } from '../../src/commands/command.js'
import { panes, pause, scratch, until } from './shared.js'

// A Cursor CLI session joined by volo cursor in a tmux pane: the built CLI, its local server, and real turns on your
// Cursor account's default model, in a folder of its own. Cursor keeps the chats under ~/.cursor/projects, as for any
// folder you work in.
const SERVER = `volo-cursor-${process.pid}`
const TEST_MS = 10 * 60_000
const live = scratch('cursor', TEST_MS), { root, start, stop } = live
const { tmux, pane, send, log, status, run, type, feed } = panes(live, SERVER)
const WORK = join(root, 'work'), HOOKS = join(WORK, '.cursor', 'hooks.json'), LOG = join(live.home, 'logs', 'cua-live.log')
const took = async (s: string) => /\bonline\b/.test(await status(s))

describe.skipIf(!(onPath('tmux', live.env.PATH) && onPath('cursor-agent', live.env.PATH)))('volo cursor', () => {
  beforeAll(async () => {
    mkdirSync(WORK)
    writeFileSync(join(WORK, 'notes.txt'), 'The first word is apricot.\n')
    await start()
    tmux('new-session', '-d', '-s', 'keep')
  }, 120_000)
  afterAll(() => {
    try { tmux('kill-server') } catch { /* already gone */ }
    stop()
  })

  test('a message waits for the first turn typed there, which is copied to the chat; then messages are answered, with their steps', async () => {
    run('cua', WORK, ['cursor', '--trust'])
    expect(await until(() => existsSync(LOG) && /new Cursor session/.test(log('cua')), 120_000), pane('cua')).toBe(true)
    expect(existsSync(HOOKS)).toBe(true)
    await pause(2000)
    const early = send('cua', 'Reply with just the word: early')
    await type('cua', 'Reply with just the word: typed')
    expect(await early).toMatchObject({ status: 0, stdout: 'early' })
    const rows = await feed('cua')
    expect(rows[0]).toMatchObject({ origin: 'line', text: 'new Cursor session' })
    expect(rows.find((m) => m.origin === 'terminal')).toMatchObject({ text: 'Reply with just the word: typed', status: 'done', reply: 'typed' })

    expect(await send('cua', 'Read notes.txt and reply with just its fifth word')).toMatchObject({ status: 0, stdout: 'apricot' })
    expect(log('cua')).toMatch(/→ Read .*notes\.txt/)
  }, TEST_MS)

  test('Esc stops a message, and the next waits for a turn typed there, as Cursor runs no follow-up after Esc', async () => {
    const counting = send('cua', 'Without using any tool, write the numbers from 1 to 3000, one per line, and nothing else')
    expect(await until(() => /\b100\b/.test(pane('cua')), 60_000), pane('cua')).toBe(true)
    tmux('send-keys', '-t', 'cua', 'Escape')
    expect(await counting).toMatchObject({ status: 1, stderr: 'stopped in the terminal' })
    expect(await until(async () => !(await took('cua')), 10_000)).toBe(true)
    const after = send('cua', 'Reply with just the word: after')
    // Esc puts the stopped prompt back in Cursor's input box.
    tmux('send-keys', '-t', 'cua', 'C-u')
    await type('cua', 'Reply with just the word: back')
    expect(await after).toMatchObject({ status: 0, stdout: 'after' })
  }, TEST_MS)

  test('/new starts a new chat, marked in the chat, which takes messages', async () => {
    await type('cua', '/new')
    // Cursor drops what is typed while it opens the new chat.
    await pause(3000)
    await type('cua', 'Reply with just the word: fresh')
    expect(await until(async () => (await feed('cua')).filter((m) => m.origin === 'line').length === 2, 60_000)).toBe(true)
    expect(await send('cua', 'Reply with just the word: again')).toMatchObject({ status: 0, stdout: 'again' })
  }, TEST_MS)

  test('quitting ends volo cursor with Cursor\'s exit code, closes the session, and takes volo\'s entries out of the hooks file', async () => {
    tmux('send-keys', '-t', 'cua', 'C-c')
    await pause(1000)
    tmux('send-keys', '-t', 'cua', 'C-c')
    expect(await until(() => /EXIT=0/.test(pane('cua')), 30_000), pane('cua')).toBe(true)
    expect(await until(async () => /\bclosed\b/.test(await status('cua')), 30_000)).toBe(true)
    expect(existsSync(join(WORK, '.cursor'))).toBe(false)
  }, TEST_MS)
})
