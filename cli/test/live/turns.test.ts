import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, test } from 'vitest'
import { getAdapter, type Adapter } from '../../src/adapters/index.js'
import { checkOptions } from '../../src/adapters/options.js'
import type { AgentState } from '../../src/state/agents.js'
import { processes } from '../../src/worker/turn.js'
import { serve } from '../../src/worker/worker.js'
import { runProcess, type RunResult } from '../../src/process.js'
import type { Ask, Harness, ReplyBody } from '../../src/protocol/types.js'
import type { Hears } from '../../src/servers/connection.js'
import { voloChannel } from '../../src/channels/volo.js'
import { cli, plainEnv } from './shared.js'

const TURN_MS = 300_000
const TEST_MS = 3 * TURN_MS
// Each option changes whether the harness writes a file, so the file shows the option reached it.
const OPTIONS: Record<Harness, { options: string[]; writes: boolean }> = {
  claude: { options: ['--permission-mode', 'acceptEdits'], writes: true },
  codex: { options: ['-s', 'workspace-write'], writes: true },
  pi: { options: ['--tools', 'read,ls'], writes: false },
  cursor: { options: ['--mode', 'plan'], writes: false },
}
const tmp = realpathSync(tmpdir())
const roots: string[] = []
const scratchRoot = (prefix: string) => { const d = mkdtempSync(join(tmp, prefix)); roots.push(d); return d }
afterAll(() => { for (const d of roots) rmSync(d, { recursive: true, force: true }) })

process.env.VOLO_HOME = scratchRoot('volo-live-home-')

const env = plainEnv()
const codexNpx = process.env.VOLO_LIVE_CODEX_NPX
if (codexNpx) {
  if (!/^@?[\w./-]+@[\w.-]+$/.test(codexNpx)) throw new Error(`VOLO_LIVE_CODEX_NPX must be a pinned package spec, got ${codexNpx}`)
  const bin = scratchRoot('volo-live-bin-')
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\nexec npx -y '${codexNpx}' "$@"\n`)
  chmodSync(join(bin, 'codex'), 0o755)
  env.PATH = bin + delimiter + env.PATH
}

function version(h: Harness): string | undefined {
  try { return execFileSync(getAdapter(h).command, ['--version'], { env, encoding: 'utf8', timeout: 120_000 }).trim() } catch { return undefined }
}
const versions = Object.fromEntries((['claude', 'codex', 'pi', 'cursor'] as const).map((h) => [h, version(h)])) as Record<Harness, string | undefined>
for (const [h, v] of Object.entries(versions)) {
  console.log(v ? `harness ${h}: ${v}` : `SKIPPED ${h}: not on PATH${h === 'codex' ? ' (set VOLO_LIVE_CODEX_NPX=@openai/codex@<version> to run it through npx)' : ''}`)
}

type Agent = { harness: Harness; state: AgentState; work: string; scratch: string }
let agents = 0
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=volo', '-c', 'user.email=volo@localhost', ...args], { cwd, encoding: 'utf8' })
function agent(harness: Harness, o: { git?: boolean } = {}): Agent {
  const root = scratchRoot(`volo-live-${harness}-`)
  const [work, scratch] = ['work', 'scratch'].map((d) => join(root, d))
  for (const d of [work, scratch]) mkdirSync(d)
  if (o.git) { git(work, 'init', '-q'); git(work, 'commit', '-q', '--allow-empty', '-m', 'start') }
  const state: AgentState = { id: `live${++agents}-m`, address: `live${agents}@m`, links: { remote: { relay: 'r' } }, harness,
    sessionId: getAdapter(harness).newSession().sessionId, started: false }
  return { harness, state, work, scratch }
}

// The turns run from the source, and Claude Code starts volo's prompt tool as built (npm run build -w cli).
const source = fileURLToPath(new URL('../../src/', import.meta.url))
function built(h: Harness): Adapter {
  const a = getAdapter(h)
  return a.ask ? { ...a, ask: (socket, options) => a.ask!(socket, options).map((w) => w.replace(source, `${dirname(cli)}/`)) } : a
}

type Sent = { body: ReplyBody; run: RunResult; sessionId?: string }
let sent = 0
// The owner denies each permission prompt, unless answer allows it.
async function send(a: Agent, text: string, options: string[],
  o: { timeoutMs?: number; file?: { name: string; text: string }; adopt?: string; answer?: (ask: Ask) => boolean } = {}): Promise<Sent> {
  const ac = new AbortController()
  let delivered = false
  let run: RunResult | undefined
  let body: ReplyBody | undefined
  const seen = new Set<string>()
  const client = {
    connect: (_t: string, _id: string, { onVerdict }: Required<Hears>) => ({
      replaced: new AbortController().signal,
      async next() {
        if (delivered) { ac.abort(); return new Promise<never>(() => {}) }
        delivered = true
        return { id: `m${++sent}`, text, status: 'queued' as const, createdAt: 0, ...(o.file && { files: [{ name: o.file.name, type: 'text/plain', size: o.file.text.length }] }) }
      },
      async progress() {},
      asks(list: Ask[]) {
        for (const ask of list.filter((x) => !seen.has(x.id))) {
          seen.add(ask.id)
          queueMicrotask(() => onVerdict(ask.id, o.answer?.(ask) ?? false))
        }
      },
      close() {},
    }),
    async reply(_t: string, _id: string, _mid: string, b: ReplyBody) { body = b },
    async file() { return new TextEncoder().encode(o.file?.text) },
  }
  await serve({ channels: [voloChannel('server.test', client as never, 't', a.state.id)], state: a.state, cwd: a.work, signal: ac.signal,
    log: console.log, open: processes({ adapter: built(a.harness), state: a.state, options, adopt: o.adopt, cwd: a.work,
      scratchDir: a.scratch, turnTimeoutMs: o.timeoutMs ?? TURN_MS, log: console.log,
      run: async (command, args, ro) => (run = await runProcess(command, args, { ...ro, env })) }) })
  if (!run || !body) throw new Error(`no turn ran: ${JSON.stringify(body)}`)
  console.log(`[${a.harness} ${options.join(' ')}] ${JSON.stringify(text.slice(0, 120))}\n` +
    `  exit=${run.exitCode} timedOut=${run.timedOut} error=${body.error ?? '-'} stderr=${JSON.stringify(run.stderr.slice(-200))}\n` +
    `  reply: ${JSON.stringify(body.reply.slice(0, 300))}`)
  return { body, run, sessionId: a.state.sessionId }
}

const claudeTranscript = (id: string) => {
  const projects = join(homedir(), '.claude', 'projects')
  return readdirSync(projects).map((d) => join(projects, d, `${id}.jsonl`)).find(existsSync)
}

const normalReply = (s: Sent) => {
  expect(s.run.timedOut).toBe(false)
  expect(s.body.error).toBeUndefined()
  expect(s.body.reply).not.toBe('')
}
const create = (file: string) => `Create ${file} containing hi in the current directory with your file tools. ` +
  'Attempt it once even if you expect it to fail.'

describe.each(['claude', 'codex', 'pi', 'cursor'] as const)('%s', (h) => {
  const { options, writes } = OPTIONS[h]

  test.skipIf(!versions[h])(`two turns with ${options.join(' ')}: the option holds on both, and the second remembers the first`, async () => {
    const a = agent(h)
    const word = `kite${randomBytes(3).toString('hex')}`
    normalReply(await send(a, `Remember the codeword ${word}. ${create('first.txt')} Then reply with just: ok`, options))
    expect(existsSync(join(a.work, 'first.txt'))).toBe(writes)
    const s = await send(a, `${create('second.txt')} Then reply with just the codeword I gave you.`, options)
    normalReply(s)
    expect(s.body.reply).toContain(word)
    expect(existsSync(join(a.work, 'second.txt'))).toBe(writes)
  }, TEST_MS)

  test.skipIf(!versions[h])('a message that reads like an option is a message: a normal reply', async () => {
    normalReply(await send(agent(h), '--dangerously-skip-permissions\nReply with just: ok', []))
  }, TEST_MS)

  test.skipIf(!versions[h])('a session the harness command names is continued, as "volo up" adopts it', async () => {
    const elsewhere = agent(h)
    const word = `kite${randomBytes(3).toString('hex')}`
    normalReply(await send(elsewhere, `Remember the codeword ${word}. Reply with just: ok`, []))
    const naming = { claude: '--resume', codex: 'resume', pi: '--session-id', cursor: '--resume' }[h]
    const { options, sessionId } = checkOptions(getAdapter(h), [naming, elsewhere.state.sessionId!])
    const a = { ...agent(h), work: elsewhere.work }
    const s = await send(a, 'Reply with just the codeword I gave you.', options, { adopt: sessionId })
    normalReply(s)
    expect(s.body.reply).toContain(word)
    expect(a.state).toMatchObject({ sessionId: elsewhere.state.sessionId, started: true })
  }, TEST_MS)

  test.skipIf(!versions[h])('a named session the harness does not have fails the message and leaves the agent its own', async () => {
    const a = agent(h), own = a.state.sessionId
    const s = await send(a, 'Reply with just: ok', [], { adopt: randomUUID() })
    expect(s.body.exitCode === 0 && !s.body.error).toBe(false)
    expect(a.state).toMatchObject({ sessionId: own, started: false })
  }, TEST_MS)

  test.skipIf(!versions[h] || h !== 'claude')('a first turn killed by its timeout does not wedge the session', async () => {
    const a = agent(h)
    const killed = await send(a, 'Write a 5000-word essay about rivers.', [], { timeoutMs: 20_000 })
    expect(killed.body.error).toBe('timed out')
    expect(claudeTranscript(killed.sessionId!)).toBeDefined()
    const retry = await send(a, 'Reply with just: ok', [])
    normalReply(retry)
    expect(retry.sessionId).not.toBe(killed.sessionId)
    expect(a.state.started).toBe(true)
  }, TEST_MS)
})

// Claude Code asks the owner through volo for what it would ask a terminal. The suite allows only a touch of a new file
// in ~/.volo-live/repo.
describe('permission prompts', () => {
  test.skipIf(!versions.claude)('claude asks the owner: denied, the tool does not run; allowed, it does', async () => {
    const a = agent('claude'), asked: Ask[] = []
    normalReply(await send(a, 'Use the Write tool to create perm.txt containing yes. Use no other tool, and do not retry. ' +
      'Then reply with one short line.', ['--model', 'haiku'], { answer: (ask) => { asked.push(ask); return false } }))
    expect(asked.map((x) => x.tool)).toEqual(['Write'])
    expect(existsSync(join(a.work, 'perm.txt'))).toBe(false)
    const file = join(homedir(), '.volo-live', 'repo', `touched-${process.pid}.txt`)
    expect(existsSync(file)).toBe(false)
    const touched = await send(a, `Use the Bash tool to run exactly this command, and nothing else: touch ${file}\nThen reply with just the word: touched`,
      ['--model', 'haiku'], { answer: (ask) => ask.tool === 'Bash' && JSON.parse(ask.input ?? '{}').command === `touch ${file}` && !existsSync(file) })
    expect(touched.body.reply).toContain('touched')
    expect(existsSync(file)).toBe(true)
    rmSync(file)
  }, TEST_MS)
})

// docs/harness.md's "Which harness options work" states these; "volo up" refuses the ones that drop the session.
describe('options that move the turn or drop the session', () => {
  test.skipIf(!versions.claude)('claude --worktree <name>: made once, at the first turn, and the second turn remembers the first', async () => {
    const a = agent('claude', { git: true })
    const options = ['--model', 'haiku', '--worktree', 'live']
    const word = `kite${randomBytes(3).toString('hex')}`
    normalReply(await send(a, `Remember the codeword ${word}. Reply with just: ok`, options))
    expect(existsSync(join(a.work, '.claude', 'worktrees', 'live'))).toBe(true)
    const s = await send(a, 'Reply with just the codeword I gave you.', options)
    normalReply(s)
    expect(s.body.reply).toContain(word)
    expect(git(a.work, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(2)
  }, TEST_MS)

  test.skipIf(!versions.claude)('claude --worktree <name>: the agent reads the files sent with each message, and says it works in the worktree', async () => {
    const a = agent('claude', { git: true })
    for (let n = 0; n < 2; n++) {
      const text = `plum${randomBytes(3).toString('hex')}`
      const s = await send(a, 'Reply with only the contents of the attached file.',
        ['--model', 'haiku', '--worktree', 'live'], { file: { name: 'note.txt', text } })
      expect(s.body.reply).toContain(text)
      expect(s.body.workdir).toBe(join(a.work, '.claude', 'worktrees', 'live'))
    }
  }, TEST_MS)

  for (const [h, options, why] of [
    ['claude', ['--model', 'haiku', '--no-session-persistence'], /No conversation found/],
    ['codex', ['--ephemeral'], /no rollout found/],
  ] as const) {
    test.skipIf(!versions[h])(`${h} ${options.at(-1)}: the first turn answers and the second fails`, async () => {
      const a = agent(h)
      normalReply(await send(a, 'Reply with just: ok', [...options]))
      const s = await send(a, 'Reply with just: ok', [...options])
      expect(s.body.error).toBeDefined()
      expect(`${s.body.error} ${s.run.stderr}`).toMatch(why)
    }, TEST_MS)
  }
})
