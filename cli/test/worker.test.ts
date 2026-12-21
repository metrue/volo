import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { getAdapter, type Adapter } from '../src/adapters/index.js'
import { readAgent, readOutbox, removeAgent, writeAgent, writeOutbox, type AgentState } from '../src/state/agents.js'
import { serve } from '../src/worker/worker.js'
import type { Channel } from '../src/channels/channel.js'
import { voloChannel } from '../src/channels/volo.js'
import { processes, type Event, type Open } from '../src/worker/turn.js'
import { ServerError } from '../src/servers/client.js'
import type { RunResult } from '../src/process.js'
import { MAX_TEXT_BYTES, utf8Bytes } from '../src/protocol/limits.js'
import type { Ask, CopyBody, Message, ReplyBody } from '../src/protocol/types.js'

let home: string
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'volo-d-')); process.env.VOLO_HOME = home })
afterEach(() => { delete process.env.VOLO_HOME; rmSync(home, { recursive: true, force: true }) })

const msg = (id: string, text: string): Message => ({ id, text, status: 'queued', createdAt: 0 })
const ok = (reply: string, extra: Partial<RunResult> = {}): RunResult =>
  ({ exitCode: 0, stdout: JSON.stringify({ type: 'result', result: reply }), stderr: '', timedOut: false, ...extra })

// 'answer' stands for the server answering without a message (the socket opening, or a pong); 'replaced' for the server
// closing the socket because another "volo up" took over.
type Step = Message | 'answer' | 'replaced' | Error
type RunStep = RunResult | ((signal: AbortSignal, onLine?: (line: string) => void) => Promise<RunResult>)
type Opts = { replyFailures?: number; rejectReplies?: Error[]; adapter?: Adapter; progressError?: Error; cwd?: string; adopt?: string; open?: Open }
const never = () => new Promise<never>(() => {})
function setup(steps: Step[], runs: RunStep[], opts: Opts = {}) {
  const ac = new AbortController()
  const adapter = opts.adapter ?? getAdapter('claude')
  const state: AgentState = { id: 'a-m', address: 'a@m', harness: 'claude',
    sessionId: adapter.newSession().sessionId, started: false, links: { cloud: { relay: 'r', agentToken: 'AT' } } }
  writeAgent(state)
  const saved = readAgent('a-m')
  const logs: string[] = []
  const replies: Array<{ mid: string; body: ReplyBody }> = []
  const progress: Array<{ mid: string; lines: string[]; at: number }> = []
  const runCalls: Array<{ command: string; args: string[]; stdin: string; cwd: string; timeoutMs: number }> = []
  const sleeps: number[] = []
  const takeover = new AbortController()
  const takeOver = () => takeover.abort()
  let failuresLeft = opts.replyFailures ?? 0
  const rejects = [...(opts.rejectReplies ?? [])]
  const client = {
    connect: (_t: string, _id: string, { onAnswer }: { onAnswer: () => void }) => ({
      replaced: takeover.signal,
      async next(): Promise<Message> {
        let s = steps.shift()
        while (s === 'answer') { onAnswer(); s = steps.shift() }
        if (s === 'replaced') { takeOver(); throw new Error('replaced') }
        if (s === undefined) { ac.abort(); return never() }
        if (s instanceof Error) throw s
        return s
      },
      async progress(mid: string, lines: string[]) {
        progress.push({ mid, lines, at: Date.now() })
        if (opts.progressError) throw opts.progressError
      },
      close() {},
    }),
    async reply(_t: string, _id: string, mid: string, body: ReplyBody) {
      replies.push({ mid, body })
      const rej = rejects.shift()
      if (rej) throw rej
      if (failuresLeft-- > 0) throw new Error('network down')
    },
    async file(_t: string, _id: string, mid: string, n: number) {
      if (n === 1) throw new ServerError(404, 'not found')
      return new TextEncoder().encode(`${mid}:${n}`)
    },
  }
  const run = async (command: string, args: string[],
    o: { cwd: string; stdin: string; timeoutMs: number; signal: AbortSignal; onLine?: (line: string) => void }) => {
    runCalls.push({ command, args, stdin: o.stdin, cwd: o.cwd, timeoutMs: o.timeoutMs })
    const step = runs.shift()!
    const r = typeof step === 'function' ? await step(o.signal, o.onLine) : step
    for (const line of r.stdout.split('\n')) if (line) o.onLine?.(line)
    return r
  }
  const cwd = opts.cwd ?? '/work', log = (l: string) => { logs.push(l) }
  const go = () => serve({
    channels: [voloChannel('cloud', client as never, 'AT', state.id)], state, cwd, signal: ac.signal, log,
    sleep: async (ms) => { sleeps.push(ms) },
    open: opts.open ?? processes({ adapter, state, options: [], adopt: opts.adopt, cwd, scratchDir: join(home, 'scratch'), turnTimeoutMs: 1234,
      log, run: run as never }),
  })
  return { go, ac, state, saved, logs, replies, progress, runCalls, sleeps, takeOver }
}

test('one message: runs the turn with the text on stdin and replies with the parsed reply', async () => {
  const t = setup([msg('m1', 'hello')], [ok('hi there')])
  expect(await t.go()).toBe('stopped')
  expect(t.runCalls).toHaveLength(1)
  expect(t.runCalls[0]).toMatchObject({ command: 'claude', stdin: 'hello', cwd: '/work', timeoutMs: 1234 })
  expect(t.replies).toEqual([{ mid: 'm1', body: { exitCode: 0, reply: 'hi there', stderr: '' } }])
})

test('the reply names the model the harness said it used', async () => {
  const lines = [{ type: 'assistant', message: { model: 'claude-opus-5-5', content: [] } }, { type: 'result', result: 'hi' }]
  const t = setup([msg('m1', 'hello')], [async (_signal, onLine) => { lines.forEach((l) => onLine?.(JSON.stringify(l))); return ok('hi') }])
  expect(await t.go()).toBe('stopped')
  expect(t.replies).toEqual([{ mid: 'm1', body: { exitCode: 0, reply: 'hi', stderr: '', model: 'claude-opus-5-5' } }])
})

test('a message with files: saves them in the folder, tells the harness where they are, and logs the count', async () => {
  const cwd = join(home, 'work')
  const m: Message = { ...msg('m1', 'look'), files: [{ name: 'a.png', type: 'image/png', size: 4 },
    { name: 'gone.txt', type: 'text/plain', size: 1 }, { name: '../a.png', type: 'image/png', size: 4 }] }
  const t = setup([m], [ok('seen')], { cwd })
  await t.go()
  expect(readFileSync(join(cwd, '.volo/uploads/m1/a.png'), 'utf8')).toBe('m1:0')
  expect(readFileSync(join(cwd, '.volo/uploads/m1/a-2.png'), 'utf8')).toBe('m1:2')
  expect(readFileSync(join(cwd, '.volo/.gitignore'), 'utf8')).toBe('*\n')
  expect(t.runCalls[0].stdin).toBe('look\n\nAttached files (in this folder):\n' +
    '- .volo/uploads/m1/a.png (image/png, 4 bytes)\n- gone.txt: could not be fetched (server 404: not found)\n' +
    '- .volo/uploads/m1/a-2.png (image/png, 4 bytes)')
  expect(t.logs.some((l) => l.includes('"look" + 3 files'))).toBe(true)
})

test('names a case-insensitive folder would merge are told apart, and an existing .volo/.gitignore is kept', async () => {
  const cwd = join(home, 'work')
  mkdirSync(join(cwd, '.volo'), { recursive: true }); writeFileSync(join(cwd, '.volo/.gitignore'), 'mine\n')
  const m: Message = { ...msg('m1', ''), files: [{ name: 'Report.txt', type: 'text/plain', size: 4 }, { name: 'report.txt', type: 'text/plain', size: 4 }] }
  const t = setup([m], [ok('seen')], { cwd })
  await t.go()
  expect(t.runCalls[0].stdin).toBe('Attached files (in this folder):\n- .volo/uploads/m1/Report.txt (text/plain, 4 bytes)\n' +
    '- report-2.txt: could not be fetched (server 404: not found)')
  expect(readFileSync(join(cwd, '.volo/.gitignore'), 'utf8')).toBe('mine\n')
})

test('a harness that says it works in another folder gets each message\'s files there before it reads them, and the reply names that folder', async () => {
  const cwd = join(home, 'work'), tree = join(home, 'tree')
  mkdirSync(cwd); mkdirSync(tree)
  const file = (id: string): Message => ({ ...msg(id, 'look'), files: [{ name: 'a.txt', type: 'text/plain', size: 4 }] })
  const inTree: boolean[] = []
  const turn = async (_signal: AbortSignal, onLine?: (line: string) => void) => {
    onLine?.(JSON.stringify({ type: 'system', subtype: 'init', cwd: tree }))
    inTree.push(existsSync(join(tree, '.volo/uploads', `m${inTree.length + 1}`, 'a.txt')))
    return ok('seen')
  }
  const t = setup([file('m1'), file('m2')], [turn, turn], { cwd })
  await t.go()
  expect(inTree).toEqual([true, true])
  expect(existsSync(join(cwd, '.volo/uploads/m1'))).toBe(false)
  expect(readFileSync(join(tree, '.volo/.gitignore'), 'utf8')).toBe('*\n')
  expect(t.replies.map((r) => r.body.workdir)).toEqual([tree, tree])
  expect(t.runCalls.map((c) => c.cwd)).toEqual([cwd, cwd])
})

test('a harness working in the agent\'s folder adds nothing to the reply, and a folder it names that is not there keeps the files where they are', async () => {
  const here = setup([msg('m1', 'a')], [async (_signal, onLine) => { onLine?.(JSON.stringify({ type: 'system', subtype: 'init', cwd: '/work' })); return ok('hi') }])
  await here.go()
  expect(here.replies[0].body).toEqual({ exitCode: 0, reply: 'hi', stderr: '' })
  const cwd = join(home, 'work')
  const m: Message = { ...msg('m1', 'look'), files: [{ name: 'a.txt', type: 'text/plain', size: 4 }] }
  const t = setup([m], [async (_signal, onLine) => { onLine?.(JSON.stringify({ type: 'system', subtype: 'init', cwd: join(home, 'gone') })); return ok('seen') }], { cwd })
  await t.go()
  expect(readFileSync(join(cwd, '.volo/uploads/m1/a.txt'), 'utf8')).toBe('m1:0')
  expect(existsSync(join(home, 'gone'))).toBe(false)
})

test('a message id that is not a plain name moves and removes nothing', async () => {
  const cwd = join(home, 'work'), tree = join(home, 'tree')
  mkdirSync(cwd); mkdirSync(tree); writeFileSync(join(cwd, 'keep.txt'), 'mine')
  const t = setup([msg('../..', 'look')], [async (_signal, onLine) => { onLine?.(JSON.stringify({ type: 'system', subtype: 'init', cwd: tree })); return ok('seen') }], { cwd })
  await t.go()
  expect(readFileSync(join(cwd, 'keep.txt'), 'utf8')).toBe('mine')
  expect(existsSync(join(tree, 'keep.txt'))).toBe(false)
})

test('the agent\'s folder spelled another way is still the agent\'s folder', async () => {
  const cwd = join(home, 'work')
  mkdirSync(cwd)
  const t = setup([msg('m1', 'a')], [async (_signal, onLine) => { onLine?.(JSON.stringify({ type: 'system', subtype: 'init', cwd: `${cwd}/` })); return ok('hi') }], { cwd })
  await t.go()
  expect(t.replies[0].body).toEqual({ exitCode: 0, reply: 'hi', stderr: '' })
})

test('old uploads are pruned when the worker starts', async () => {
  const cwd = join(home, 'work'), old = join(cwd, '.volo/uploads/old'), fresh = join(cwd, '.volo/uploads/fresh')
  mkdirSync(old, { recursive: true }); mkdirSync(fresh, { recursive: true })
  utimesSync(old, 0, 0)
  await setup([], [], { cwd }).go()
  expect(existsSync(old)).toBe(false)
  expect(existsSync(fresh)).toBe(true)
})

test('second message uses the later-turn form with the session id from the first', async () => {
  const t = setup([msg('m1', 'a'), msg('m2', 'b')], [ok('1'), ok('2')])
  await t.go()
  const id = t.state.sessionId!
  expect(t.runCalls[0].args).toContain('--session-id')
  expect(t.runCalls[0].args).toContain(id)
  expect(t.runCalls[1].args).toContain('--resume')
  expect(t.runCalls[1].args).toContain(id)
  expect(readAgent('a-m')).toMatchObject({ sessionId: id, started: true })
})

test('timeout → reply error "timed out", then the next message is still processed', async () => {
  const t = setup([msg('m1', 'a'), msg('m2', 'b')],
    [{ exitCode: null, stdout: '', stderr: 'slow', timedOut: true }, ok('fine')])
  await t.go()
  expect(t.replies[0].body).toMatchObject({ exitCode: null, error: 'timed out', stderr: 'slow' })
  expect(t.replies[1].body).toMatchObject({ exitCode: 0, reply: 'fine' })
})

test('spawn error and parse error → failed reply with the reason; loop continues', async () => {
  const t = setup([msg('m1', 'a'), msg('m2', 'b'), msg('m3', 'c')], [
    { exitCode: null, stdout: '', stderr: '', timedOut: false, spawnError: 'spawn claude ENOENT' },
    { exitCode: 0, stdout: 'not json', stderr: '', timedOut: false },
    ok('fine'),
  ])
  await t.go()
  expect(t.replies[0].body).toMatchObject({ exitCode: null, error: 'spawn claude ENOENT' })
  expect(t.replies[1].body.error).toBe('Claude Code returned no result (exit 0): not json')
  expect(t.replies[2].body.reply).toBe('fine')
})

test('a non-zero exit with a parseable reply still sends the reply with its exit code', async () => {
  const t = setup([msg('m1', 'a')], [ok('partial', { exitCode: 3 })])
  await t.go()
  expect(t.replies[0].body).toEqual({ exitCode: 3, reply: 'partial', stderr: '' })
})

test('stderr is capped to its last 4096 characters', async () => {
  const t = setup([msg('m1', 'a')], [ok('x', { stderr: 'a'.repeat(5000) + 'END' })])
  await t.go()
  expect(t.replies[0].body.stderr).toHaveLength(4096)
  expect(t.replies[0].body.stderr.endsWith('END')).toBe(true)
})

test('reply POST failing 3 times then succeeding: run called once, reply called 4 times', async () => {
  const t = setup([msg('m1', 'a')], [ok('hi')], { replyFailures: 3 })
  await t.go()
  expect(t.runCalls).toHaveLength(1)
  expect(t.replies).toHaveLength(4)
  expect(t.sleeps).toEqual([1000, 2000, 4000])
})

test('a permanent 4xx on the reply gets one short failure reply, then is dropped', async () => {
  const t = setup([msg('m1', 'a'), msg('m2', 'b')], [ok('1', { stderr: 'e'.repeat(3000) }), ok('2')],
    { rejectReplies: [new ServerError(409), new ServerError(409)] })
  await t.go()
  expect(t.replies.map((r) => r.mid)).toEqual(['m1', 'm1', 'm2'])
  expect(t.replies[1].body).toEqual({ exitCode: 0, reply: '', stderr: 'e'.repeat(1000), error: 'reply rejected by server (409)' })
})

test('connection errors back off 1s, 2s, 4s … capped at 30s', async () => {
  const boom = () => new Error('offline')
  const t = setup(Array.from({ length: 7 }, boom), [])
  expect(await t.go()).toBe('stopped')
  expect(t.sleeps).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000])
  expect(t.runCalls).toHaveLength(0)
})

test('backoff restarts once the server answers', async () => {
  const t = setup([new Error('x'), new Error('x'), 'answer', new Error('x')], [])
  await t.go()
  expect(t.sleeps).toEqual([1000, 2000, 1000])
})

test('a connection closed as replaced ends with "replaced" and runs nothing', async () => {
  const t = setup(['replaced', msg('m1', 'a')], [ok('x')])
  expect(await t.go()).toBe('replaced')
  expect(t.runCalls).toHaveLength(0)
})

test('a first turn that exits non-zero leaves started false', async () => {
  const t = setup([msg('m1', 'a')], [ok('boom', { exitCode: 1 })])
  await t.go()
  expect(t.state.started).toBe(false)
  expect(readAgent('a-m')?.started).toBe(false)
})

test('a turn whose adapter.turn throws is replied to as failed and the loop continues', async () => {
  const t = setup([msg('m1', 'a'), msg('m2', 'b')], [])
  t.state.sessionId = 'not-a-uuid'
  t.state.started = true
  await t.go()
  expect(t.runCalls).toHaveLength(0)
  expect(t.replies.map((r) => r.mid)).toEqual(['m1', 'm2'])
  expect(t.replies[0].body).toMatchObject({ exitCode: null, reply: '' })
  expect(t.replies[0].body.error).toMatch(/session/i)
})

test('abort while a turn is running: the run gets the signal, nothing is replied or saved', async () => {
  const t = setup([msg('m1', 'a'), msg('m2', 'b')], [async (signal) => {
    t.ac.abort()
    expect(signal.aborted).toBe(true)
    return { exitCode: null, stdout: '', stderr: '', timedOut: false, aborted: true }
  }])
  expect(await t.go()).toBe('stopped')
  expect(t.runCalls).toHaveLength(1)
  expect(t.replies).toHaveLength(0)
  expect(readAgent('a-m')).toEqual(t.saved)
})

test('a takeover by another volo up during a turn aborts it, skips reply and save, and returns replaced', async () => {
  const t = setup([msg('m1', 'a')], [(signal) => new Promise<RunResult>((resolve) => {
    signal.addEventListener('abort', () => resolve({ exitCode: null, stdout: '', stderr: '', timedOut: false, aborted: true }))
    t.takeOver()
  })])
  expect(await t.go()).toBe('replaced')
  expect(t.replies).toHaveLength(0)
  expect(readAgent('a-m')).toEqual(t.saved)
})

test('a session that ends by itself: the worker sends the reply it already has, takes no other message and lets go of it', async () => {
  const sent: string[] = []
  let closed = false
  const open: Open = (onEvent) => ({
    async send({ text }) {
      sent.push(text)
      onEvent({ type: 'ended', reason: 'the harness exited' })
      return { exitCode: 0, reply: 'last', stderr: '' }
    },
    close() { closed = true },
  })
  const steps: Step[] = [msg('m1', 'a'), msg('m2', 'b')]
  const t = setup(steps, [], { open })
  expect(await t.go()).toBe('stopped')
  expect(sent).toEqual(['a'])
  expect(steps).toEqual([msg('m2', 'b')])
  expect(t.replies).toEqual([{ mid: 'm1', body: { exitCode: 0, reply: 'last', stderr: '' } }])
  expect(closed).toBe(true)
  expect(t.logs.some((l) => l.endsWith('the session ended: the harness exited'))).toBe(true)
})

test('a first turn that exits 0 but fails to parse leaves started false, and the next turn is a first turn again', async () => {
  const uuid = '11111111-1111-4111-8111-111111111111'
  const seen: boolean[] = []
  let parses = 0
  const adapter: Adapter = { harness: 'codex', command: 'codex', rules: {}, takes: [], permissions: { said: '', options: [] },
    newSession: () => ({ started: false }),
    turn: (session) => { seen.push(session.started); return { command: 'codex', args: [], stdin: '', observe: () => [],
      async parse() { if (parses++ === 0) throw new Error('bad output'); return { reply: 'ok', sessionId: uuid } } } } }
  const t = setup([msg('m1', 'a'), msg('m2', 'b')], [ok('x'), ok('y')], { adapter })
  t.state.sessionId = undefined
  await t.go()
  expect(seen).toEqual([false, false])
  expect(t.replies[0].body.error).toBe('bad output')
  expect(t.state).toMatchObject({ started: true, sessionId: uuid })
})

test('a failing state write does not turn a successful turn into a failed reply', async () => {
  const t = setup([msg('m1', 'a')], [ok('fine')])
  mkdirSync(join(home, 'agents', `a-m.json.${process.pid}.tmp`))
  expect(await t.go()).toBe('stopped')
  expect(t.replies).toEqual([{ mid: 'm1', body: { exitCode: 0, reply: 'fine', stderr: '' } }])
  expect(t.logs.join('\n')).toMatch(/could not save agent state/)
})

test('the real default sleep keeps the process alive while backing off (no injected sleep)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'volo-alive-'))
  let alive: boolean
  let out = ''
  try {
    const cli = fileURLToPath(new URL('..', import.meta.url))
    // The built output is needed so plain node can run the worker; it is built into a temp dir to leave dist alone.
    execFileSync(join(cli, '../node_modules/.bin/tsc'), ['-p', join(cli, 'tsconfig.build.json'), '--outDir', dir])
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
    const file = join(dir, 'probe.mjs')
    writeFileSync(file, `
    import { ServerClient } from './servers/client.js'
    import { voloChannel } from './channels/volo.js'
    import { serve } from './worker/worker.js'
    import { processes } from './worker/turn.js'
    import { getAdapter } from './adapters/index.js'
    const state = { id: 'a-m', address: 'a@m', harness: 'claude', started: false, links: {} }, log = (l) => console.log(l)
    const r = await serve({ channels: [voloChannel('cloud', new ServerClient('http://127.0.0.1:1'), 'T', state.id)],
      state, cwd: '.', signal: new AbortController().signal, log,
      open: processes({ adapter: getAdapter('claude'), state, options: [], cwd: '.', scratchDir: '.', turnTimeoutMs: 1000, log }) })
    console.log('worker returned ' + r)`)
    const child = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'pipe'], cwd: dir })
    let exited = false
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { out += d })
    child.on('exit', () => { exited = true })
    await new Promise((r) => setTimeout(r, 2500))
    alive = !exited
    child.kill('SIGKILL')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  expect(alive, out).toBe(true)
  expect(out.match(/connection failed/g)?.length).toBeGreaterThan(1)
  expect(out).not.toContain('worker returned')
}, 60_000)

test('a harness that asks volo for its permissions asks the owner: the verdict reaches the turn, and its prompts close with it', async () => {
  const ask: Ask = { id: 'toolu_1', tool: 'Bash', text: 'touch x' }, events: Event[] = [], verdicts: string[] = []
  let socket = '', args: string[] = []
  const adapter: Adapter = { ...getAdapter('claude'), ask: (s) => { socket = s; return ['--asks'] } }
  // Claude Code's turn, with volo's prompt tool in it: one prompt, then the reply once it is answered.
  const run = async (_command: string, given: string[], o: { onLine?: (line: string) => void }) => {
    args = given
    const tool = connect(socket)
    tool.write(`${JSON.stringify({ channel: true })}\n${JSON.stringify({ signal: { type: 'ask', ask } })}\n`)
    for await (const line of createInterface({ input: tool })) { verdicts.push(line); break }
    tool.destroy()
    o.onLine?.(JSON.stringify({ type: 'result', result: 'done' }))
    return ok('done')
  }
  const state: AgentState = { id: 'a-m', address: 'a@m', harness: 'claude', sessionId: adapter.newSession().sessionId, started: false, links: {} }
  writeAgent(state)
  const runner = processes({ adapter, state, options: ['--model', 'haiku'], cwd: home, scratchDir: home, turnTimeoutMs: 5000,
    run: run as never, log: () => {} })((e) => { events.push(e) })
  const reply = runner.send({ id: 'm1', text: 'go' })
  await vi.waitFor(() => expect(events).toContainEqual({ type: 'asks', asks: [ask] }))
  runner.decide!('nope', true)
  runner.decide!('toolu_1', false)
  expect(await reply).toMatchObject({ exitCode: 0, reply: 'done' })
  expect(args.slice(-3)).toEqual(['--asks', '--model', 'haiku'])
  expect(verdicts).toEqual([JSON.stringify({ verdict: { id: 'toolu_1', allow: false } })])
  expect(events).toEqual([{ type: 'asks', asks: [ask] }, { type: 'step', line: 'asks to use Bash' }, { type: 'asks', asks: [] },
    { type: 'step', line: 'denied from the chat: Bash' }])
  runner.close()
})

test('session state is persisted to the agent file', async () => {
  const t = setup([msg('m1', 'a')], [ok('hi')])
  await t.go()
  const saved = JSON.parse(readFileSync(join(home, 'agents', 'a-m.json'), 'utf8'))
  expect(saved).toMatchObject({ id: 'a-m', started: true, sessionId: t.state.sessionId })
})

test('a session named at up becomes the agent\'s once a message is answered in it; until then the agent keeps its own', async () => {
  const adopt = '11111111-2222-4333-8444-555555555555'
  const missing = { exitCode: 1, stdout: '', stderr: 'No conversation found', timedOut: false }
  const wrong = setup([msg('m1', 'a')], [missing], { adopt })
  const own = wrong.state.sessionId
  await wrong.go()
  expect(wrong.runCalls[0].args).toEqual(expect.arrayContaining(['--resume', adopt]))
  expect(readAgent('a-m')).toMatchObject({ sessionId: own, started: false })
  expect(wrong.logs.some((l) => l.includes(`session ${adopt} gave no reply, so it is not saved`))).toBe(true)

  const right = setup([msg('m1', 'a'), msg('m2', 'b')], [missing, ok('hi')], { adopt })
  await right.go()
  expect(right.runCalls.map((c) => c.args[c.args.indexOf('--resume') + 1])).toEqual([adopt, adopt])
  expect(readAgent('a-m')).toMatchObject({ sessionId: adopt, started: true })
})

test('a first turn that is killed is retried under a fresh session id, since Claude refuses to reuse one', async () => {
  const t = setup([msg('m1', 'a'), msg('m2', 'b')], [{ exitCode: 143, stdout: '', stderr: '', timedOut: true }, ok('fine')])
  const stored = t.state.sessionId!
  await t.go()
  const ids = t.runCalls.map((c) => c.args[c.args.indexOf('--session-id') + 1])
  expect(t.runCalls.every((c) => c.args.includes('--session-id'))).toBe(true)
  expect(new Set([stored, ...ids]).size).toBe(3)
  expect(t.replies[1].body.reply).toBe('fine')
  expect(readAgent('a-m')).toMatchObject({ sessionId: ids[1], started: true })
})

test('saving the session keeps the agent token another up wrote to disk while the worker ran', async () => {
  const t = setup([msg('m1', 'a')], [async () => {
    writeAgent({ ...t.state, links: { cloud: { relay: 'r', agentToken: 'NEWER' } } })
    return ok('hi')
  }])
  t.state.links.cloud!.agentToken = 'AT'
  writeAgent(t.state)
  await t.go()
  expect(readAgent('a-m')).toMatchObject({ links: { cloud: { agentToken: 'NEWER' } }, started: true, sessionId: t.state.sessionId })
})

test('an agent file removed during a turn is not recreated, and the reply is still sent', async () => {
  const t = setup([msg('m1', 'a')], [async () => { removeAgent('a-m'); return ok('hi') }])
  await t.go()
  expect(readAgent('a-m')).toBeUndefined()
  expect(t.replies[0].body.reply).toBe('hi')
})

test('an unreadable agent file is logged and left as it is', async () => {
  const t = setup([msg('m1', 'a')], [async () => { writeFileSync(join(home, 'agents', 'a-m.json'), '{broken'); return ok('hi') }])
  await t.go()
  expect(readFileSync(join(home, 'agents', 'a-m.json'), 'utf8')).toBe('{broken')
  expect(t.logs.join('\n')).toMatch(/session not saved/)
  expect(t.replies[0].body.reply).toBe('hi')
})

test('the worker never writes its in-memory copy of the agent token', async () => {
  const t = setup([msg('m1', 'a')], [ok('hi')])
  t.state.links.cloud!.agentToken = 'STALE'
  await t.go()
  expect(readAgent('a-m')).toMatchObject({ links: { cloud: { agentToken: 'AT' } }, started: true })
})

const toolUse = (name: string, input: object) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } })
const said = (text: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
const resultLine = (reply: string) => JSON.stringify({ type: 'result', result: reply })

test('the terminal shows the message starting, each step with paths relative to the working directory, and how it ended', async () => {
  const t = setup([msg('3f2a1c4b-0000-4000-8000-000000000001', 'Read the\nnarrator files'), msg('m2', 'b')], [
    ok('done', { stdout: [toolUse('Read', { file_path: '/work/src/a.ts' }), said('Found it.'), resultLine('done')].join('\n') }),
    { exitCode: 1, stdout: '', stderr: 'boom', timedOut: false },
  ])
  await t.go()
  const lines = t.logs.map((l) => l.replace(/^\d\d:\d\d:\d\d/, 'HH:MM:SS'))
  expect(lines).toEqual([
    'HH:MM:SS ▶ 3f2a1c4b "Read the narrator files"',
    'HH:MM:SS   → Read src/a.ts',
    'HH:MM:SS   Found it.',
    expect.stringMatching(/^HH:MM:SS ✓ 3f2a1c4b done in \d+s$/),
    'HH:MM:SS ▶ m2 "b"',
    expect.stringMatching(/^HH:MM:SS ✗ m2 failed after \d+s: Claude Code returned no result \(exit 1\): boom$/),
  ])
})

test('progress reaches the server in order, at most one post per second, all of it before the reply', async () => {
  const steps = ['a', 'b', 'c', 'd', 'e'].map((s) => toolUse('Read', { file_path: `/work/${s}` }))
  const t = setup([msg('m1', 'go')], [async (_signal, onLine) => {
    for (const line of steps) { onLine!(line); await new Promise((r) => setTimeout(r, 100)) }
    return ok('fin')
  }])
  await t.go()
  expect(t.progress.flatMap((p) => p.lines)).toEqual(['→ Read a', '→ Read b', '→ Read c', '→ Read d', '→ Read e'])
  expect(t.progress.every((p) => p.mid === 'm1')).toBe(true)
  for (let i = 1; i < t.progress.length; i++) expect(t.progress[i].at - t.progress[i - 1].at).toBeGreaterThanOrEqual(990)
  expect(t.progress.length).toBeLessThanOrEqual(2)
  expect(t.replies).toEqual([{ mid: 'm1', body: { exitCode: 0, reply: 'fin', stderr: '' } }])
})

test('a connection that cannot take progress costs only the log: one notice, no more that turn, the reply still sent', async () => {
  const lines = [toolUse('Read', { file_path: '/work/a' }), toolUse('Read', { file_path: '/work/b' }), resultLine('fine')].join('\n')
  const t = setup([msg('m1', 'go'), msg('m2', 'go')], [ok('fine', { stdout: lines }), ok('fine', { stdout: lines })],
    { progressError: new Error('not connected') })
  await t.go()
  expect(t.replies.map((r) => r.body.reply)).toEqual(['fine', 'fine'])
  expect(t.progress.map((p) => p.mid)).toEqual(['m1', 'm2'])
  expect(t.logs.filter((l) => l.startsWith('progress not shown on the page'))).toEqual([
    'progress not shown on the page: not connected', 'progress not shown on the page: not connected'])
})

const until = async (cond: () => boolean) => { for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10)) }
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))

// A server for each name in steps: each fake link serves its steps, then answers pongs until every link is done and the
// worker is idle.
type ChannelStep = Message | Error | (() => Promise<Message>)
function setupChannels(steps: Record<string, ChannelStep[]>, runs: RunStep[],
  o: { copyErrors?: number; copyError?: Error; slowCopyOf?: string; copyHangs?: boolean; revive?: () => Promise<void>
    takenOver?: string; cwd?: string; uncopied?: string } = {}) {
  const ac = new AbortController()
  const names = Object.keys(steps)
  const each = <T>(make: () => T): Record<string, T> => Object.fromEntries(names.map((n) => [n, make()]))
  const adapter = getAdapter('claude')
  const state: AgentState = { id: 'a-m', address: 'a@m', harness: 'claude', sessionId: adapter.newSession().sessionId, started: false,
    links: { local: { relay: 'l', agentToken: 'LT' }, cloud: { relay: 'r', agentToken: 'RT' } } }
  writeAgent(state)
  const events: string[] = []
  const copies = each<CopyBody[]>(() => [])
  const progress = each<Array<{ mid: string; lines: string[] }>>(() => [])
  const replies = each<Array<{ mid: string; body: ReplyBody }>>(() => [])
  const stdins: string[] = []
  let copyErrors = o.copyErrors ?? 0
  let running = 0
  // Every turn has its reply, and a link replied to asks again only once its turn's copies are over.
  const lastReply = each(() => -1), lastAsk = each(() => -1)
  const done = () => names.every((n) => steps[n].length === 0 && lastAsk[n] > lastReply[n]) && runs.length === 0 && running === 0 &&
    names.reduce((sum, n) => sum + replies[n].length, 0) === stdins.length && readOutbox('a-m').length === 0
  const replaced = each(() => new AbortController())
  const channel = (name: string): Channel => ({
    name, ...(name === 'local' && o.revive ? { revive: o.revive } : {}),
    listen: ({ onAnswer }) => ({
      replaced: replaced[name].signal,
      async next(): Promise<Message> {
        lastAsk[name] = events.length
        events.push(`poll:${name}`)
        onAnswer()
        if (o.takenOver === name) { replaced[name].abort(); throw new Error('replaced') }
        const s = steps[name].shift()
        if (s === undefined) {
          while (!ac.signal.aborted) {
            await delay(5)
            onAnswer()
            if (done()) ac.abort()
          }
          return never()
        }
        if (s instanceof Error) throw s
        const m = typeof s === 'function' ? await s() : s
        events.push(`got:${name}:${m.id}`)
        return m
      },
      async progress(mid: string, lines: string[]) { progress[name].push({ mid, lines }) },
      note() {},
      asks() {},
      close() {},
    }),
    async reply(mid: string, body: ReplyBody) {
      lastReply[name] = events.length
      events.push(`reply:${name}:${mid}`)
      replies[name].push({ mid, body })
    },
    ...o.uncopied !== name && { async copy(b: CopyBody) {
      copies[name].push(b)
      events.push(`copying:${name}:${b.sourceId}`)
      if (o.copyHangs) await new Promise(() => {})
      if (o.slowCopyOf === b.sourceId) await new Promise((r) => setTimeout(r, 40))
      if (o.copyError) throw o.copyError
      if (copyErrors-- > 0) throw new TypeError('fetch failed')
      events.push(`copy:${name}:${b.sourceId}${b.reply ? ':final' : ''}`)
      return { id: `copy-${b.sourceId}`, text: b.text, status: 'running' as const, createdAt: b.createdAt, origin: b.origin }
    } },
    async file() { return new Uint8Array() },
  })
  const run = async (_c: string, _a: string[], r: { stdin: string; signal: AbortSignal; onLine?: (line: string) => void }) => {
    stdins.push(r.stdin)
    events.push(`run:${r.stdin}`)
    running++
    const step = runs.shift()!
    const res = typeof step === 'function' ? await step(r.signal, r.onLine) : step
    for (const line of res.stdout.split('\n')) if (line) r.onLine?.(line)
    events.push(`ran:${r.stdin}`)
    running--
    return res
  }
  const logs: string[] = []
  const cwd = o.cwd ?? '/work', log = (l: string) => { logs.push(l) }
  const go = () => serve({ channels: names.map(channel), state, cwd, signal: ac.signal, log, sleep: async () => {},
    open: processes({ adapter, state, options: [], cwd, scratchDir: join(home, 'scratch'), turnTimeoutMs: 1234, log, run: run as never }) })
  return { go, ac, state, events, copies, progress, replies, stdins, logs }
}
const at = (id: string, text: string, createdAt: number): Message => ({ id, text, status: 'queued', createdAt })
const toolLine = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/work/a.ts' } }] } })

test('a message from either link runs in the one session, oldest first', async () => {
  const t = setupChannels({ local: [at('l1', 'from local', 1)], cloud: [at('r1', 'from cloud', 2)] }, [ok('one'), ok('two')])
  expect(await t.go()).toBe('stopped')
  expect(t.stdins).toEqual(['from local', 'from cloud'])
  expect(t.replies.local).toEqual([{ mid: 'l1', body: { exitCode: 0, reply: 'one', stderr: '' } }])
  expect(t.replies.cloud).toEqual([{ mid: 'r1', body: { exitCode: 0, reply: 'two', stderr: '' } }])
  expect(readAgent('a-m')).toMatchObject({ started: true, sessionId: t.state.sessionId })
})

test('an agent on three servers copies a turn to the two it did not come from, as one sent remotely', async () => {
  const t = setupChannels({ local: [], cloud: [at('c1', 'hi', 3)], corp: [] }, [ok('done')])
  await t.go()
  const base = { sourceId: 'c1', text: 'hi', createdAt: 3, origin: 'remote' }, reply = { exitCode: 0, reply: 'done', stderr: '' }
  expect(t.copies).toEqual({ local: [base, { ...base, reply }], cloud: [], corp: [base, { ...base, reply }] })
  expect(t.replies).toEqual({ local: [], cloud: [{ mid: 'c1', body: reply }], corp: [] })
})

test('a channel that keeps no copies is sent none: a turn from another channel is copied only where copies are kept', async () => {
  const t = setupChannels({ local: [], cloud: [at('c1', 'hi', 3)], folder: [] }, [ok('done')], { uncopied: 'folder' })
  await t.go()
  const base = { sourceId: 'c1', text: 'hi', createdAt: 3, origin: 'remote' }, reply = { exitCode: 0, reply: 'done', stderr: '' }
  expect(t.copies).toEqual({ local: [base, { ...base, reply }], cloud: [], folder: [] })
  expect(t.replies.cloud).toEqual([{ mid: 'c1', body: reply }])
})

test('a turn is copied to the other link: copy at start, progress to both, final copy with the reply', async () => {
  const t = setupChannels({ local: [at('l1', 'hi', 7)], cloud: [] }, [{ ...ok('done'), stdout: `${toolLine}\n${JSON.stringify({ type: 'result', result: 'done' })}` }])
  await t.go()
  const base = { sourceId: 'l1', text: 'hi', createdAt: 7, origin: 'local' }
  expect(t.copies.cloud).toEqual([base, { ...base, reply: { exitCode: 0, reply: 'done', stderr: '' } }])
  expect(t.copies.local).toEqual([])
  expect(t.progress.local).toEqual([{ mid: 'l1', lines: ['→ Read a.ts'] }])
  expect(t.progress.cloud).toEqual([{ mid: 'copy-l1', lines: ['→ Read a.ts'] }])
  expect(t.replies.cloud).toEqual([])
  expect(t.events.indexOf('copy:cloud:l1')).toBeLessThan(t.events.indexOf('run:hi'))
})

test('a link is never polled while the worker holds a message from it', async () => {
  let turnStarted!: () => void
  const started = new Promise<void>((r) => { turnStarted = r })
  const t = setupChannels({ local: [at('l1', 'first', 1)], cloud: [async () => { await started; return at('r1', 'second', 2) }] },
    [async () => { turnStarted(); await new Promise((r) => setTimeout(r, 30)); return ok('a') }, ok('b')])
  await t.go()
  expect(t.stdins).toEqual(['first', 'second'])
  const e = t.events
  expect(e.indexOf('got:cloud:r1')).toBeLessThan(e.indexOf('ran:first'))
  const pollsWhileHeld = e.slice(e.indexOf('got:cloud:r1'), e.indexOf('reply:cloud:r1')).filter((x) => x === 'poll:cloud')
  expect(pollsWhileHeld).toEqual([])
  expect(e.slice(e.indexOf('run:second'), e.indexOf('ran:second')).filter((x) => x.startsWith('poll:'))).toEqual([])
  expect(e.slice(e.indexOf('run:first'), e.indexOf('ran:first')).filter((x) => x.startsWith('poll:'))).toEqual([])
})

test('a failed copy goes to the outbox and is sent once the link answers again', async () => {
  const t = setupChannels({ local: [at('l1', 'hi', 3)], cloud: [] }, [ok('done')], { copyErrors: 2 })
  await t.go()
  const final = { sourceId: 'l1', text: 'hi', createdAt: 3, origin: 'local', reply: { exitCode: 0, reply: 'done', stderr: '' } }
  expect(t.copies.cloud.at(-1)).toEqual(final)
  expect(t.events.join(' ')).toContain('copy:cloud:l1:final')
  expect(readOutbox('a-m')).toEqual([])
})

test('a takeover on either link stops the worker as replaced', async () => {
  const t = setupChannels({ local: [], cloud: [] }, [], { takenOver: 'cloud' })
  expect(await t.go()).toBe('replaced')
})

const slowly = (ms: number, reply: string): RunStep => async () => { await delay(ms); return ok(reply) }

test('after a turn the oldest message across both servers runs first, even when the newer one\'s server answers first', async () => {
  let firstDone!: () => void
  const done = new Promise<void>((r) => { firstDone = r })
  // The local server pushes a message during the turn; the cloud one, asked again after it, answers later.
  const t = setupChannels({ local: [async () => { await done; return at('lB', 'newer', 200) }],
    cloud: [at('r0', 'zero', 1), async () => { await done; await delay(30); return at('rA', 'older', 100) }] },
  [async () => { await delay(20); firstDone(); return ok('a') }, ok('b'), ok('c')])
  await t.go()
  expect(t.stdins).toEqual(['zero', 'older', 'newer'])
})

test('a message claimed during a turn waits for an older one the other server holds', async () => {
  let started!: () => void
  const turn = new Promise<void>((r) => { started = r })
  const t = setupChannels({ local: [at('l0', 'zero', 1), at('lA', 'older', 50)],
    cloud: [async () => { await turn; return at('rB', 'newer', 100) }] },
  [async () => { started(); await delay(20); return ok('a') }, ok('b'), ok('c')])
  await t.go()
  expect(t.stdins).toEqual(['zero', 'older', 'newer'])
})

test('no server is polled while a turn runs, also when an outbox flush is under way', async () => {
  writeOutbox('a-m', [{ link: 'cloud', body: { sourceId: 'old', text: 'x', createdAt: 0, origin: 'local', reply: { exitCode: 0, reply: 'y', stderr: '' } } }])
  const t = setupChannels({ local: [async () => { await delay(10); return at('l1', 'hi', 5) }], cloud: [] },
    [slowly(80, 'done')], { slowCopyOf: 'old' })
  await t.go()
  const e = t.events
  expect(e.slice(e.indexOf('run:hi'), e.indexOf('ran:hi')).filter((x) => x.startsWith('poll:'))).toEqual([])
})

test('a copy that hangs does not stop Ctrl-C', async () => {
  const t = setupChannels({ local: [at('l1', 'hi', 1)], cloud: [] }, [ok('done')], { copyHangs: true })
  const result = t.go()
  await until(() => t.events.includes('copying:cloud:l1'))
  t.ac.abort()
  expect(await Promise.race([result, delay(2000).then(() => 'hung')])).toBe('stopped')
})

test('a copy the server rejects for good is dropped with one log line, not kept for later', async () => {
  const t = setupChannels({ local: [at('l1', 'hi', 1)], cloud: [] }, [ok('done')], { copyError: new ServerError(404, 'not found') })
  await t.go()
  expect(readOutbox('a-m')).toEqual([])
  expect(t.logs.filter((l) => l.includes('copy rejected'))).toHaveLength(1)
  expect(t.replies.local).toHaveLength(1)
})

test('a local server that stops answering is brought back before the worker retries it', async () => {
  let revived = 0
  const t = setupChannels({ local: [new TypeError('fetch failed'), at('l1', 'hi', 1)], cloud: [] }, [ok('done')],
    { revive: async () => { revived++ } })
  await t.go()
  expect(revived).toBe(1)
  expect(t.stdins).toEqual(['hi'])
})

test('a message is copied to the other server at its start and with its reply', async () => {
  const t = setupChannels({ local: [], cloud: [at('r1', 'hi all', 3)] }, [ok('done')])
  await t.go()
  const base = { sourceId: 'r1', text: 'hi all', createdAt: 3, origin: 'remote' }
  expect(t.copies.local).toEqual([base, { ...base, reply: { exitCode: 0, reply: 'done', stderr: '' } }])
})

test('a copied message carries its files\' names, not their bytes', async () => {
  const files = [{ name: 'a.png', type: 'image/png', size: 4 }]
  const t = setupChannels({ local: [], cloud: [{ ...at('r1', 'see', 3), files }] }, [ok('done')], { cwd: home })
  await t.go()
  expect(t.copies.local[0]).toEqual({ sourceId: 'r1', text: 'see', createdAt: 3, origin: 'remote', files })
})

// A session someone runs in a terminal, served through both links: it says what happens there, waiting where told,
// then ends. No server has a message for it.
function terminal(said: Array<Event | (() => Promise<unknown>)>, copy?: (link: 'local' | 'cloud', b: CopyBody) => Promise<void>) {
  const state: AgentState = { id: 'a-m', address: 'a@m', harness: 'claude', started: false,
    links: { local: { relay: 'l', agentToken: 'LT' }, cloud: { relay: 'r', agentToken: 'RT' } } }
  writeAgent(state)
  const copies: Record<string, CopyBody[]> = { local: [], cloud: [] }
  const notes: Record<string, Array<string | null>> = { local: [], cloud: [] }
  const asks: Record<string, Ask[][]> = { local: [], cloud: [] }
  const verdicts: Partial<Record<string, (id: string, allow: boolean) => void>> = {}, decided: Array<[string, boolean]> = []
  const channel = (name: 'local' | 'cloud'): Channel => ({ name,
    listen: ({ onVerdict }) => {
      verdicts[name] = onVerdict
      return { replaced: new AbortController().signal, next: never, note: (text) => { notes[name].push(text) },
        asks: (list) => { asks[name].push(list) }, progress: async () => {}, close() {} }
    },
    reply: async () => {}, file: async () => new Uint8Array(),
    async copy(b) {
      copies[name].push(b)
      await copy?.(name, b)
      return { id: `copy-${b.sourceId}`, text: b.text, status: 'done', createdAt: b.createdAt }
    },
  })
  const open: Open = (onEvent) => {
    void (async () => {
      for (const e of [...said, { type: 'ended', reason: 'claude exited' } as const]) {
        if (typeof e === 'function') await e()
        else onEvent(e)
      }
    })()
    return { send: async () => undefined, close() {}, decide: (id, allow) => { decided.push([id, allow]) } }
  }
  const go = () => serve({ channels: [channel('local'), channel('cloud')], state, cwd: '/work', signal: new AbortController().signal, log: () => {}, open })
  return { go, copies, notes, asks, verdicts, decided }
}
const answered = { exitCode: 0, reply: 'done', stderr: '', model: 'claude-haiku-5-5' }

test('a terminal session: its turns, with the folder it works in, and the lines between them are copied to every server, and its notes reach each one', async () => {
  const long = 'é'.repeat(MAX_TEXT_BYTES)
  const t = terminal([{ type: 'note', text: 'starting' }, { type: 'line', text: 'new Claude Code session' },
    { type: 'terminal', id: 't1', text: 'why?', createdAt: 5, reply: answered }, { type: 'folder', path: '/work/.claude/worktrees/ux' },
    { type: 'terminal', id: 't2', text: long, createdAt: 6, reply: answered }, { type: 'note', text: null }])
  expect(await t.go()).toBe('stopped')
  for (const link of ['local', 'cloud'] as const) {
    const [line, t1, t2] = t.copies[link]
    expect(line).toEqual({ sourceId: expect.any(String), text: 'new Claude Code session', createdAt: expect.any(Number), origin: 'line' })
    expect(t1).toEqual({ sourceId: 't1', text: 'why?', createdAt: 5, origin: 'terminal', reply: answered })
    expect(t2.reply).toEqual({ ...answered, workdir: '/work/.claude/worktrees/ux' })
    expect(utf8Bytes(t2.text)).toBeLessThanOrEqual(MAX_TEXT_BYTES)
    expect(t2.text).toMatch(/^é+\n\n\(cut: the rest is in the terminal\)$/)
    expect(t.notes[link]).toEqual(['starting', null])
  }
})

test('the prompts a session waits on reach every server, and the owner\'s answer through either reaches the session', async () => {
  const ask = { id: 'abcde', tool: 'Bash', text: 'touch x' }
  const t = terminal([{ type: 'asks', asks: [ask] }, () => delay(1).then(() => t.verdicts.cloud!('abcde', true)), { type: 'asks', asks: [] }])
  await t.go()
  expect(t.asks).toEqual({ local: [[ask], []], cloud: [[ask], []] })
  expect(t.decided).toEqual([['abcde', true]])
})

test('a server that refuses turns typed in the terminal gets none until 00:00 UTC, and one line saying why', async () => {
  const full = 'This account copies 200 turns typed in a terminal a day; the rest stay in the terminal until 00:00 UTC.'
  const typed = (id: string): Event => ({ type: 'terminal', id, text: id, createdAt: 1, reply: answered })
  const refused = () => vi.waitFor(() => expect(t.copies.cloud).toHaveLength(2))
  const t = terminal([typed('t1'), refused, typed('t2')], async (link, b) => {
    if (link === 'cloud' && b.origin === 'terminal') throw new ServerError(403, full, { limit: 'terminalTurnsPerDay', resetsAt: Date.now() + 3600_000 })
  })
  await t.go()
  expect(t.copies.local.map((b) => b.sourceId)).toEqual(['t1', 't2'])
  expect(t.copies.cloud.map((b) => b.origin === 'line' ? b.text : b.sourceId)).toEqual(['t1', full])
})

test('a session that ends lets its copies finish before the worker stops', async () => {
  let release = () => {}
  const gate = new Promise<void>((r) => { release = r })
  const t = terminal([{ type: 'terminal', id: 't1', text: 'last', createdAt: 1, reply: answered }], () => gate)
  let stopped = false
  const going = t.go().then(() => { stopped = true })
  await delay(30)
  expect(stopped).toBe(false)
  release()
  await going
  expect(t.copies.cloud).toHaveLength(1)
})

test('the folder a session says it works in between turns is where the next message\'s files go', async () => {
  const cwd = join(home, 'work'), tree = join(home, 'tree')
  mkdirSync(cwd); mkdirSync(tree)
  const found: boolean[] = []
  const open: Open = (onEvent) => {
    onEvent({ type: 'folder', path: tree })
    return { async send({ id }) { found.push(existsSync(join(tree, '.volo/uploads', id, 'a.txt'))); return { exitCode: 0, reply: 'ok', stderr: '' } },
      close() {} }
  }
  const t = setup([{ ...msg('m1', 'look'), files: [{ name: 'a.txt', type: 'text/plain', size: 4 }] }], [], { cwd, open })
  await t.go()
  expect(found).toEqual([true])
  expect(t.replies[0].body.workdir).toBe(tree)
})
