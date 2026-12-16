import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { onPath } from '../../src/commands/command.js'
import { CLAUDE } from '../../src/live/hooks.js'
import { BUSY } from '../../src/live/session.js'
import type { Ask } from '../../src/protocol/types.js'
import { panes, pause, scratch, until } from './shared.js'

// Claude Code sessions joined by volo claude, each in a tmux pane: the built CLI, its local server, and real turns. They
// run in ~/.volo-live/repo, which you trust in Claude Code once by hand (cd ~/.volo-live/repo && claude). The suite
// answers only the development-channel warning for volo's own channel: any other dialog, a trust dialog included, fails
// the test with what the pane shows. From the chat, it allows only a touch of a new file in that folder.
const REPO = join(homedir(), '.volo-live', 'repo')
const SERVER = `volo-live-${process.pid}`
const TEST_MS = 10 * 60_000
const live = scratch('session', TEST_MS), { root, home, env, volo, start, stop } = live
const { tmux, pane, send, log, status, run, type, feed, asks, decide } = panes(live, SERVER)

// Starts volo claude in a pane, answers the development-channel warning for volo's channel, and waits for the prompt.
async function open(s: string, o: { claude?: string[]; volo?: string[]; online?: boolean } = {}) {
  run(s, REPO, [...o.volo ?? [], 'claude', ...o.claude ?? ['--model', 'haiku']])
  const warned = await until(() => /Loading development channels/.test(pane(s)) || /enter to confirm|trust/i.test(pane(s)), 60_000)
  expect(warned && pane(s).includes('Channels: server:volo'), pane(s)).toBe(true)
  tmux('send-keys', '-t', s, 'Enter')
  expect(await until(() => /^❯/m.test(pane(s)) && !/Loading development channels|enter to confirm/i.test(pane(s)), 30_000), pane(s)).toBe(true)
  if (o.online ?? true) expect(await until(async () => /\bonline\b/.test(await status(s)), 30_000), log(s)).toBe(true)
}

const ready = onPath('tmux', env.PATH) && onPath('claude', env.PATH)

describe.skipIf(!ready)('volo claude', () => {
  beforeAll(async () => {
    await start()
    tmux('new-session', '-d', '-s', 'keep')
  }, 120_000)
  afterAll(() => {
    try { tmux('kill-server') } catch { /* already gone */ }
    stop()
  })

  test('a message is answered in the session, a turn typed there is copied to the chat, and Esc stops a message', async () => {
    await open('ann', { claude: ['--model', 'haiku', '--allowedTools', 'Bash(ls:*)', '--debug-file', join(root, 'ann.debug')] })
    expect(await send('ann', 'Reply with just the word: pong')).toMatchObject({ status: 0, stdout: 'pong' })
    expect(await send('ann', 'Run the shell command ls four times, one call at a time, then reply with just the word: listed'))
      .toMatchObject({ status: 0, stdout: 'listed' })
    expect(log('ann').match(/→ Bash ls/g)).toHaveLength(4)
    await type('ann', 'Reply with just the word: typed')
    expect(await until(async () => (await feed('ann')).some((m) => m.origin === 'terminal' && /typed/.test(m.reply ?? '')), 60_000)).toBe(true)
    const rows = await feed('ann')
    expect(rows[0]).toMatchObject({ origin: 'line', text: 'new Claude Code session', status: 'done' })
    expect(rows.find((m) => m.origin === 'terminal')).toMatchObject({ text: 'Reply with just the word: typed', status: 'done' })

    const counting = send('ann', 'Count from one to four hundred in words, one number per line, nothing else.')
    expect(await until(() => pane('ann').includes('← volo: Count'), 30_000)).toBe(true)
    await pause(3000)
    tmux('send-keys', '-t', 'ann', 'Escape')
    expect(await counting).toMatchObject({ status: 1, stderr: 'stopped in the terminal' })
  }, TEST_MS)

  test('/compact keeps the session, and /clear starts a new one, marked in the chat, which takes messages', async () => {
    await type('ann', '/compact')
    expect(await until(() => pane('ann').includes('Compacted'), 120_000), pane('ann')).toBe(true)
    await type('ann', '/clear')
    expect(await until(async () => (await feed('ann')).filter((m) => m.origin === 'line').length === 2, 30_000)).toBe(true)
    expect(await send('ann', 'Reply with just the word: fresh')).toMatchObject({ status: 0, stdout: 'fresh' })
  }, TEST_MS)

  test('a message sent while a dialog is open in the terminal waits, says why, and is answered once, when the dialog closes', async () => {
    await type('ann', '/model')
    expect(await until(() => pane('ann').includes('esc to cancel'), 30_000), pane('ann')).toBe(true)
    const waiting = send('ann', 'Reply with just the word: kestrel')
    expect(await until(() => log('ann').includes(CLAUDE.waiting), 30_000), log('ann')).toBe(true)
    tmux('send-keys', '-t', 'ann', 'Escape')
    expect(await waiting).toMatchObject({ status: 0, stdout: 'kestrel' })
    expect(tmux('capture-pane', '-p', '-J', '-S', '-5000', '-t', 'ann').match(/← volo: Reply with just the word: kestrel/g)).toHaveLength(1)
  }, TEST_MS)

  test('when volo\'s channel stops, the chat says why; reconnected from /mcp, the session takes messages again', async () => {
    const [, socket] = JSON.parse(readFileSync(join(home, 'scratch', 'ann-live', 'mcp.json'), 'utf8')).mcpServers.volo.args
    execFileSync('pkill', ['-f', `channel.js ${socket}`])
    expect(await until(async () => (await volo('ls', 'ann@live', '-l')).stdout.includes(CLAUDE.channelStopped), 30_000), log('ann')).toBe(true)
    await type('ann', '/mcp')
    expect(await until(() => pane('ann').includes('MCP servers'), 10_000)).toBe(true)
    for (let i = 0; i < 30 && !/❯ ✘ volo/.test(pane('ann')); i++) {
      tmux('send-keys', '-t', 'ann', 'Down')
      await pause(300)
    }
    expect(pane('ann')).toMatch(/❯ ✘ volo/)
    tmux('send-keys', '-t', 'ann', 'Enter')
    expect(await until(() => /❯ Reconnect/.test(pane('ann')), 5000), pane('ann')).toBe(true)
    tmux('send-keys', '-t', 'ann', 'Enter')
    expect(await until(async () => /\bonline\b/.test(await status('ann')), 30_000), log('ann')).toBe(true)
    expect(await send('ann', 'Reply with just the word: back')).toMatchObject({ status: 0, stdout: 'back' })
  }, TEST_MS)

  test('the hooks cost each tool call under 50 ms at the median, as claude --debug times them', () => {
    const lines = readFileSync(join(root, 'ann.debug'), 'utf8').split('\n')
    const at = (line: string) => Date.parse(line.slice(0, 24))
    const took = lines.flatMap((line, i) => line.includes('HTTP hook POST to http://127.0.0.1:')
      ? [at(lines.slice(i + 1).find((l) => l.includes('HTTP hook response status'))!) - at(line)] : []).sort((a, b) => a - b)
    console.log(`volo's HTTP hooks, ${took.length} calls: median ${took[took.length >> 1]} ms, slowest ${took.at(-1)} ms`)
    expect(took.length).toBeGreaterThan(10)
    expect(took[took.length >> 1]).toBeLessThan(50)
  })

  test('quitting ends volo claude with claude\'s exit code, and the chat shows the session closed', async () => {
    await type('ann', '/exit')
    expect(await until(() => pane('ann').includes('EXIT=0'), 30_000), pane('ann')).toBe(true)
    expect(await until(async () => /\bclosed\b/.test(await status('ann')), 30_000)).toBe(true)
  }, TEST_MS)

  // A message that reaches the session as Enter is pressed on a typed prompt can arrive just after that turn started:
  // the turn takes it, and volo delivers it again once the turn ends. Each try presses Enter a little later after the
  // worker takes the message, which is when it goes in.
  test.each([['Haiku', ['--model', 'haiku']], ['the default model', []]])('20 messages racing typed prompts on %s are each answered once, by their own turn', async (model, claude) => {
    const s = model === 'Haiku' ? 'race' : 'race-default'
    await open(s, { claude })
    let raced = 0
    for (let i = 0; i < 20; i++) {
      const before = log(s).length
      tmux('send-keys', '-t', s, '-l', `Reply with just the word: typed${i}`)
      const message = send(s, `Reply with just the word: sent${i}`)
      while (!log(s).slice(before).includes('▶')) await pause(5)
      await pause((i % 10) * 20)
      tmux('send-keys', '-t', s, 'Enter')
      const r = await message
      expect(r.status === 0 ? r.stdout : r.stderr).toMatch(new RegExp(`^sent${i}$|^the session was busy; send it again$`))
      raced += log(s).slice(before).split(BUSY).length - 1
      expect(await until(() => pane(s).includes(`⏺ typed${i}`) && !/esc to interrupt/.test(pane(s)), 60_000), pane(s)).toBe(true)
    }
    console.log(`${model}: ${raced} of 20 messages were taken by a typed turn and delivered again`)
    await type(s, '/exit')
  }, 2 * TEST_MS)

  test('a permission prompt shows in the chat for as long as it waits, and the owner\'s Deny or Allow there answers it', async () => {
    const perm = join(REPO, 'perm.txt'), touched = join(REPO, `touched-${process.pid}.txt`)
    expect(existsSync(perm) || existsSync(touched)).toBe(false)
    await open('bob', { claude: ['--model', 'haiku', '--permission-mode', 'default'] })
    const asked = async (tool: string) => {
      let found: Ask | undefined
      await until(async () => (found = (await asks('bob')).find((a) => a.tool === tool)) !== undefined, 60_000)
      return found
    }
    const writing = send('bob', 'Use the Write tool to create the file perm.txt containing yes. Use no other tool, and do not retry.')
    const write = await asked('Write')
    expect(write, log('bob')).toMatchObject({ tool: 'Write', id: expect.stringMatching(/^[a-z]{5}$/) })
    expect(log('bob')).toContain('asks to use Write')
    // Claude Code says it is idle after 60 s at a prompt: a permission prompt is not that.
    await pause(70_000)
    expect(log('bob')).not.toMatch(/[✓✗] \w+ (done|failed)/)
    expect(await asks('bob')).toEqual([write])
    expect(await decide('bob', write!.id, false)).toBe(204)
    expect(await writing).toMatchObject({ status: 0 })
    expect(log('bob')).toContain('denied from the chat: Write')
    expect([existsSync(perm), await asks('bob')]).toEqual([false, []])

    const touching = send('bob', `Use the Bash tool to run exactly this command, and nothing else: touch ${touched}\nThen reply with just the word: touched`)
    const bash = await asked('Bash')
    expect(bash?.input, log('bob')).toMatch(new RegExp(`^\\{\\s*"command":\\s*"touch ${touched.replaceAll('.', '\\.')}"[,}]`))
    expect(await decide('bob', bash!.id, true)).toBe(204)
    expect(await touching).toMatchObject({ status: 0, stdout: 'touched' })
    expect(existsSync(touched)).toBe(true)
    rmSync(touched)

    // A prompt answered at the terminal leaves the chat once its turn ends.
    await type('bob', 'Use the Write tool to create the file perm.txt containing yes. Use no other tool.')
    expect(await asked('Write')).toBeTruthy()
    tmux('send-keys', '-t', 'bob', 'Escape')
    expect(await until(async () => (await asks('bob')).length === 0, 30_000), log('bob')).toBe(true)
    expect(existsSync(perm)).toBe(false)
    await type('bob', '/exit')
  }, TEST_MS)

  test('with --messages-only nothing typed is copied, and the chat says so', async () => {
    await open('cy', { volo: ['--messages-only'] })
    await type('cy', 'Reply with just the word: private')
    expect(await until(() => /⏺ private/.test(pane('cy')), 60_000), pane('cy')).toBe(true)
    expect(await send('cy', 'Reply with just the word: shared')).toMatchObject({ status: 0, stdout: 'shared' })
    const rows = await feed('cy')
    expect(rows.map((m) => m.origin ?? 'chat')).toEqual(['line', 'chat'])
    expect(rows[0].text).toBe('new Claude Code session; turns typed in its terminal stay there')
    await type('cy', '/exit')
  }, TEST_MS)

  test('your own Stop hook still runs: when it makes a turn go on, the message gets the first answer and the rest is copied', async () => {
    const once = join(root, 'blocked')
    const hook = `test -e ${once} && exit 0; touch ${once}; echo '{"decision":"block","reason":"Now also reply with just the word: more"}'`
    await open('dee', { claude: ['--model', 'haiku', '--settings', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: hook }] }] } })] })
    expect(await send('dee', 'Reply with just the word: first')).toMatchObject({ status: 0, stdout: 'first' })
    expect(await until(async () => (await feed('dee')).some((m) => m.origin === 'terminal' && /more/.test(m.reply ?? '')), 60_000)).toBe(true)
    expect(existsSync(once)).toBe(true)
    await type('dee', '/exit')
  }, TEST_MS)

  test('with your hooks off, the session takes no message, and the chat says why', async () => {
    await open('eve', { claude: ['--model', 'haiku', '--settings', '{"disableAllHooks": true}'], online: false })
    expect(await until(async () => (await volo('ls', 'eve@live', '-l')).stdout.includes(CLAUDE.starting), 30_000), log('eve')).toBe(true)
    expect(await status('eve')).not.toMatch(/\bonline\b/)
    await type('eve', '/exit')
  }, TEST_MS)

  test('a turn that fails fails its message with what the terminal shows', async () => {
    await open('fay', { claude: ['--model', 'claude-nonexistent-9'] })
    const r = await send('fay', 'Reply with just the word: never')
    expect(r.status).toBe(1)
    expect(r.stderr).not.toMatch(/^$|stopped without an answer/)
    await type('fay', '/exit')
  }, TEST_MS)

  test('a cd during a message\'s turn leaves its files where they landed, and the next message\'s go where the session is', async () => {
    rmSync(join(REPO, 'sub'), { recursive: true, force: true })
    await open('hal', { claude: ['--model', 'haiku', '--allowedTools', 'Read', 'Bash(mkdir:*)', 'Bash(cd:*)'] })
    const note = join(root, 'note.txt')
    writeFileSync(note, 'heron')
    expect(await volo('send', 'hal@live', '--file', note, 'Read the file sent with this message. Then, with Bash, run `mkdir -p sub` ' +
      'and then `cd sub`, one call each. Then reply with just the content of the file.')).toMatchObject({ status: 0, stdout: 'heron' })
    expect(existsSync(join(REPO, 'sub', '.volo'))).toBe(false)
    expect(await volo('send', 'hal@live', '--file', note, 'Reply with just the word: ok')).toMatchObject({ status: 0, stdout: 'ok' })
    expect(existsSync(join(REPO, 'sub', '.volo', 'uploads'))).toBe(true)
    rmSync(join(REPO, 'sub'), { recursive: true, force: true })
    await type('hal', '/exit')
  }, TEST_MS)

  test('claude ends with its launcher: after kill -9 of volo claude, no session is left running', async () => {
    await open('gus')
    // Only claude is started with the agent's settings file; volo claude is its parent.
    const claude = Number(execFileSync('pgrep', ['-f', join(home, 'scratch', 'gus-live', 'settings.json')], { encoding: 'utf8' }))
    process.kill(Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(claude)], { encoding: 'utf8' })), 'SIGKILL')
    const running = () => { try { process.kill(claude, 0); return true } catch { return false } }
    expect(await until(() => !running(), 30_000), pane('gus')).toBe(true)
    expect(await until(async () => !/\bonline\b/.test(await status('gus')), 60_000)).toBe(true)
  }, TEST_MS)
})
