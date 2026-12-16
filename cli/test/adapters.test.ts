import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { codexSessionId } from '../src/adapters/codex.js'
import { getAdapter, resolveHarness, type Session, type Turn } from '../src/adapters/index.js'
import { checkOptions } from '../src/adapters/options.js'
import type { RunResult } from '../src/process.js'
import type { Harness } from '../src/protocol/types.js'

const root = mkdtempSync(join(tmpdir(), 'volo-adapters-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
// Codex's own records on this machine are never read.
process.env.CODEX_HOME = join(root, 'codex')
const freshDir = () => mkdtempSync(join(root, 'turn-'))
const dir = freshDir()
const later = (sessionId: string): Session => ({ sessionId, started: true })
const result = (stdout: string, o: Partial<RunResult> = {}): RunResult =>
  ({ exitCode: 0, stdout, stderr: '', timedOut: false, ...o })
const fixtureDir = join(import.meta.dirname, 'fixtures')
const fixture = (name: string): RunResult => JSON.parse(readFileSync(join(fixtureDir, `${name}.json`), 'utf8'))
// What the worker does: every stdout line goes through observe while the turn runs, then parse.
function consume(t: Turn, r: RunResult) {
  const progress = r.stdout.split('\n').filter(Boolean).flatMap((line) => t.observe(line))
  return { progress, parse: () => t.parse(r) }
}

const U = '11111111-2222-4333-8444-555555555555'
const CODEX_THREAD = '01a1dcf5-4145-7cf1-963c-b790a9b26dca'
const last = join(dir, 'last.txt')
const codex = getAdapter('codex')

test.each(['claude', 'codex', 'pi', 'cursor'])('%s: message text is on stdin and absent from args', (h) => {
  const a = getAdapter(h)
  for (const s of [a.newSession(), later(U)]) {
    const t = a.turn(s, '--dangerously-skip-permissions', [], dir)
    expect(t.stdin.trim()).toBe('--dangerously-skip-permissions')
    expect(t.args).not.toContain('--dangerously-skip-permissions')
  }
})

const opts = ['--model', 'x']
const table: Record<Harness, { first: string[]; later: string[] }> = {
  claude: {
    first: ['-p', '--output-format', 'stream-json', '--verbose', '--session-id', U, ...opts],
    later: ['-p', '--output-format', 'stream-json', '--verbose', '--resume', U, ...opts],
  },
  codex: {
    first: ['exec', ...opts, '--skip-git-repo-check', '--json', '-o', last, '-'],
    later: ['exec', ...opts, 'resume', '--skip-git-repo-check', '--json', '-o', last, U, '-'],
  },
  cursor: {
    first: ['--print', '--output-format', 'stream-json', '--trust', ...opts],
    later: ['--print', '--output-format', 'stream-json', '--trust', ...opts, '--resume', U],
  },
  pi: {
    first: ['-p', '--mode', 'json', '--session-id', U, ...opts],
    later: ['-p', '--mode', 'json', '--session', U, ...opts],
  },
}

test('args for every harness × first/later turn carry the options as given', () => {
  for (const [h, want] of Object.entries(table) as [Harness, typeof table[Harness]][]) {
    const a = getAdapter(h)
    const first = a.newSession()
    if (first.sessionId) first.sessionId = U
    const got = { first: a.turn(first, 'hi', opts, dir), later: a.turn(later(U), 'hi', opts, dir) }
    expect({ first: got.first.args, later: got.later.args }, h).toEqual(want)
    expect(got.first.command).toBe(a.command)
    expect(got.later.command).toBe(got.first.command)
  }
})

test.each([
  ['claude', ['--output-format', 'json'], "--output-format would change how volo runs each message"],
  ['claude', ['--session-id=x'], '--session-id is set by volo; to continue a session, name it: --resume <id>.'],
  ['claude', ['-c'], '-c picks a session by itself; to continue a session, name it: --resume <id>.'],
  ['claude', ['--no-session-persistence'], '--no-session-persistence keeps no session, so every message after the first would fail'],
  ['claude', ['--bg'], '--bg is for an interactive session, and volo runs the harness without one'],
  ['claude', ['--desktop'], '--desktop hands the session to another app or to the cloud'],
  ['claude', ['--teleport'], '--teleport is for an interactive session'],
  ['claude', ['doctor'], "doctor is one of the harness's commands, not a session; leave it out of the harness command."],
  ['pi', ['install', 'npm:x'], "install is one of the harness's commands, not a session; leave it out of the harness command."],
  ['claude', ['--worktree', '--model', 'x'], '--worktree with no name makes a new worktree for every message; name it: --worktree <name>.'],
  ['claude', ['--version'], '--version prints something and exits, so no message would get a reply'],
  ['claude', ['--resume'], '--resume needs the id of the session to continue: --resume <id>'],
  ['claude', ['-r', 'x'], 'claude session id "x" is not a UUID'],
  ['codex', ['--json'], '--json would change how volo runs each message'],
  ['codex', ['--last'], '--last picks a session by itself; to continue a session, name it: resume <id>.'],
  ['codex', ['-C', '/tmp'], '-C sets the folder codex works in; give it to volo instead: volo up --cwd <folder>.'],
  ['codex', ['--search'], '--search is for interactive codex, and codex exec does not take it'],
  ['pi', ['--no-session'], '--no-session keeps no session'],
  ['pi', ['--export', 'a.html'], '--export prints something and exits'],
  ['pi', ['--session', 'a.jsonl'], '--session names a session by its file or part of its id; to continue a session, name it: --session-id <id>.'],
  ['cursor', ['--trust'], '--trust would change how volo runs each message'],
  ['cursor', ['-w'], '-w with no name makes a new worktree for every message'],
])('%s refuses %j and says why', (h, options, reason) => {
  expect(() => checkOptions(getAdapter(h), ['--model', 'x', ...options])).toThrow(reason)
})

test.each([
  ['claude', ['--permission-mode', 'acceptEdits', '--resume-hint', '-w', 'ux']],
  ['claude', ['--worktree=ux', '--add-dir', '../shared']],
  ['codex', ['-s', 'workspace-write', '-c', 'model_reasoning_effort=high']],
  ['cursor', ['--worktree', 'ux', '--mode', 'plan']],
  ['codex', ['--profile', 'resume']],
  ['codex', ['-m', 'e', 'a prompt', 'exec']],
  ['claude', ['--append-system-prompt', '-p']],
  ['pi', ['--system-prompt', '--continue']],
])('%s passes %j on as written', (h, options) => {
  expect(checkOptions(getAdapter(h), options)).toEqual({ options })
})

test.each([
  ['claude', ['--resume', U, '--model', 'x']], ['claude', [`--resume=${U}`, '--model', 'x']],
  ['codex', ['resume', U, '--model', 'x']], ['codex', ['--model', 'x', 'resume', U]], ['pi', ['--model', 'x', '--session-id', U]], ['cursor', ['--resume', U, '--model', 'x']],
])('%s adopts the session %j names, and leaves the rest', (h, options) => {
  expect(checkOptions(getAdapter(h), options)).toEqual({ options: ['--model', 'x'], sessionId: U })
})

test('claude sends its permission prompts to volo over the socket, unless its options already say how they are answered', () => {
  const claude = getAdapter('claude'), asks = claude.ask!('/tmp/s', ['--model', 'haiku'])
  expect(asks).toEqual(['--mcp-config', expect.any(String), '--permission-prompt-tool', 'mcp__volo__ask'])
  expect(JSON.parse(asks[1])).toEqual({ mcpServers: { volo: { command: process.execPath, args: [expect.stringMatching(/\/live\/ask\.js$/), '/tmp/s'] } } })
  for (const given of [['--permission-prompt-tool', 'mcp__mine__ask'], ['--permission-prompts=host'], ['--permission-prompts', 'host']]) {
    expect(claude.ask!('/tmp/s', given)).toEqual([])
  }
  expect(['codex', 'pi', 'cursor'].map((h) => getAdapter(h as Harness).ask)).toEqual([undefined, undefined, undefined])
})

test('claude and pi sessions get a fresh UUID; codex waits for its own id', () => {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  for (const h of ['claude', 'pi']) {
    const [x, y] = [getAdapter(h).newSession(), getAdapter(h).newSession()]
    expect(x.sessionId).toMatch(uuid)
    expect(x.sessionId).not.toBe(y.sessionId)
    expect(x.started).toBe(false)
  }
  expect(codex.newSession()).toEqual({ started: false })
})

const cursor = getAdapter('cursor')
const cursorResult = { type: 'result', subtype: 'success', is_error: false, result: ' ok ', session_id: U }
const cursorStream = (...events: unknown[]) => result(events.map((event) => JSON.stringify(event)).join('\n'))

test('Cursor replies with the answer after the last tool call and shows tool arguments without tool output', async () => {
  const tool_call = { readToolCall: { args: { path: 'notes.md' }, result: { content: 'private contents' } } }
  const say = (text: string) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  const turn = cursor.turn(cursor.newSession(), 'hi', [], dir)
  const stream = consume(turn, cursorStream(
    say('I will read notes.md.'),
    { type: 'tool_call', subtype: 'started', tool_call: { globToolCall: { args: { globPattern: '**/*.md' } } } },
    { type: 'tool_call', subtype: 'started', tool_call },
    { type: 'tool_call', subtype: 'completed', tool_call },
    say('It lists three tasks.'),
    // As observed on cursor-agent 2026.12.04: the result joins every assistant message with no separator.
    { ...cursorResult, result: 'I will read notes.md.It lists three tasks.' },
  ))
  expect(stream.progress).toEqual(['I will read notes.md.', '→ glob **/*.md', '→ read notes.md', 'It lists three tasks.'])
  await expect(stream.parse()).resolves.toEqual({ reply: 'It lists three tasks.', sessionId: U })
})

test('Cursor reports a missing login and an invalid API key as authentication', async () => {
  // Both as cursor-agent 2026.12.04 prints them.
  for (const stderr of ["Error: Authentication required. Please run 'agent login' first.", 'Warning: The provided API key is invalid.']) {
    await expect(consume(cursor.turn(cursor.newSession(), 'hi', [], dir), result('', { exitCode: 1, stderr })).parse())
      .rejects.toThrow('Cursor CLI requires authentication. Run "cursor-agent login" or set CURSOR_API_KEY.')
  }
})

test('Cursor requires a successful terminal result for the requested session', async () => {
  for (const terminal of [
    { ...cursorResult, subtype: 'error', is_error: true },
    { ...cursorResult, result: '' },
    { ...cursorResult, session_id: 'invalid' },
    { ...cursorResult, session_id: CODEX_THREAD },
  ]) {
    await expect(consume(cursor.turn(later(U), 'hi', [], dir), cursorStream(terminal)).parse()).rejects.toThrow(/Cursor CLI/)
  }
  await expect(consume(cursor.turn(later(U), 'hi', [], dir), cursorStream()).parse()).rejects.toThrow(/successful result/)
  await expect(consume(cursor.turn(later(U), 'hi', [], dir), cursorStream(cursorResult)).parse())
    .resolves.toEqual({ reply: 'ok', sessionId: U })
})

test('stored harness names are looked up exactly', () => {
  expect(() => getAdapter('claud')).toThrow(/Unknown harness "claud"/)
  expect(() => getAdapter('cursor-agent')).toThrow(/Unknown harness "cursor-agent"/)
})

test.each([
  ['cursor-agent', 'cursor'], ['agent', 'cursor'], ['claude-code', 'claude'],
  ['Claude_Code', 'claude'], ['codex-cli', 'codex'], ['pi-mono', 'pi'], [' Cursor ', 'cursor'],
])('%j resolves silently to %s', (input, harness) => {
  expect(resolveHarness(input)).toEqual({ adapter: getAdapter(harness), corrected: false })
})

test.each([
  ['cur', 'cursor'], ['claud', 'claude'], ['cadex', 'codex'], ['cusor', 'cursor'], ['cursorr', 'cursor'],
])('%j is corrected to %s', (input, harness) => {
  expect(resolveHarness(input)).toEqual({ adapter: getAdapter(harness), corrected: true })
})

test.each(['vim', 'c', 'pu', 'codaxx', 'cursor-agnt'])('unknown harness %j is rejected', (input) => {
  expect(() => resolveHarness(input)).toThrow(
    `Unknown harness ${JSON.stringify(input)} (expected claude, codex, pi or cursor)`)
})

test.each(['claude', 'codex', 'pi', 'cursor'])('%s: a session id that is not a UUID never reaches args', (h) => {
  const a = getAdapter(h)
  for (const started of [false, true]) {
    expect(() => a.turn({ sessionId: '--dangerously-bypass-approvals-and-sandbox', started }, 'hi', [], freshDir()))
      .toThrow(/session id "--dangerously-bypass-approvals-and-sandbox" is not a UUID/)
  }
})

describe.each(['claude', 'codex', 'pi', 'cursor'])('%s recorded output', (h) => {
  test.each(['turn1', 'turn2'])(`parses the recorded ${h} %s output into reply "ok"`, async (turn) => {
    const a = getAdapter(h)
    const s = turn === 'turn1' ? a.newSession() : later(h === 'codex' ? CODEX_THREAD : U)
    const d = freshDir()
    const t = a.turn(s, 'Reply with just: ok', [], d)
    if (h === 'codex') writeFileSync(join(d, 'last.txt'), readFileSync(join(fixtureDir, `codex-${turn}.last.txt`)))
    expect((await consume(t, fixture(`${h}-${turn}`)).parse()).reply).toBe('ok')
  })
})

test('codex first turn yields the session id from the recorded stream', async () => {
  const d = freshDir()
  const t = codex.turn(codex.newSession(), 'Reply with just: ok', [], d)
  writeFileSync(join(d, 'last.txt'), 'ok')
  expect(await t.parse(fixture('codex-turn1'))).toEqual({ reply: 'ok', sessionId: CODEX_THREAD })
  expect(codex.turn(later(CODEX_THREAD), 'hi', [], d).args.slice(-2)).toEqual([CODEX_THREAD, '-'])
})

test('codex session id must come from a thread.started event with a UUID', () => {
  expect(() => codexSessionId('{"type":"turn.started"}\nnot json\n')).toThrow(/Codex session id not found/)
  expect(() => codexSessionId('{"type":"thread.started","thread_id":"--last"}\n')).toThrow(/Codex session id not found/)
})

test('codex later turns resume by the session id, never --last, and refuse without one', () => {
  const t = codex.turn(later(U), 'hi', [], freshDir())
  expect(t.args).toContain('resume')
  expect(t.args.slice(-2)).toEqual([U, '-'])
  expect(t.args).not.toContain('--last')
  expect(() => codex.turn({ started: true }, 'hi', [], freshDir())).toThrow(/Codex session id/)
})

test('codex removes a stale reply file when the turn is built and after parsing it', async () => {
  const d = freshDir()
  const file = join(d, 'last.txt')
  writeFileSync(file, 'stale\n')
  const t = codex.turn(later(U), 'hi', [], d)
  expect(existsSync(file)).toBe(false)
  writeFileSync(file, 'ok\n')
  expect(await t.parse(result(''))).toEqual({ reply: 'ok', sessionId: U })
  expect(existsSync(file)).toBe(false)
  await expect(t.parse(result('', { exitCode: 1 }))).rejects.toThrow(/Codex wrote no reply \(exit 1\)/)
})

test('claude is_error output, empty stdout and non-JSON stdout each throw a readable Error', async () => {
  const claude = getAdapter('claude')
  const parse = (r: RunResult) => consume(claude.turn(later(U), 'hi', [], dir), r).parse()
  await expect(parse(result(JSON.stringify({ type: 'result', is_error: true, result: 'Credit balance is too low' }))))
    .rejects.toThrow('Claude Code reported an error: Credit balance is too low')
  await expect(parse(result(JSON.stringify({ type: 'result', is_error: true, subtype: 'error_during_execution', result: { a: 1 } }))))
    .rejects.toThrow('Claude Code reported an error: error_during_execution')
  await expect(parse(result('', { exitCode: 1 }))).rejects.toThrow(/^Claude Code returned no result \(exit 1\)$/)
  await expect(parse(result('Error: something broke\n', { exitCode: 1 })))
    .rejects.toThrow('Claude Code returned no result (exit 1): Error: something broke')
  await expect(parse(result('', { exitCode: 1, stderr: 'Not logged in' })))
    .rejects.toThrow('Claude Code returned no result (exit 1): Not logged in')
})

test('pi: a started session is opened with --session after a blank line, and one in another folder fails saying where it is', async () => {
  const t = getAdapter('pi').turn(later(U), 'hi', [], dir)
  expect(t.args).toEqual(expect.arrayContaining(['--session', U]))
  expect(t.stdin).toBe('\nhi')
  const stderr = 'Session found in different project: /work/api\nFork this session into current directory? [y/N] Aborted.\n'
  await expect(consume(t, result('', { stderr })).parse()).rejects.toThrow(
    'Session found in different project: /work/api. Pi continues a session only there: run "volo up" in that folder')
})

test('pi empty stdout throws a readable Error', async () => {
  const t = getAdapter('pi').turn(later(U), 'hi', [], dir)
  await expect(consume(t, result('  \n{"type":"agent_end"}\n', { exitCode: 1 })).parse()).rejects.toThrow('Pi returned no reply (exit 1)')
})

describe('progress lines from a recorded turn that reads a.txt (contents "hello") with one tool call', () => {
  const tools = (h: Harness) => result(readFileSync(join(fixtureDir, `${h}-tools.jsonl`), 'utf8'))
  test('claude: the Read call and the answer; the reply is the result event', async () => {
    const { progress, parse } = consume(getAdapter('claude').turn(later(U), 'hi', [], freshDir()), tools('claude'))
    expect(progress).toEqual(['→ Read /work/a.txt', 'hello'])
    expect((await parse()).reply).toBe('hello')
  })
  test('codex: its messages and the command without the shell wrapper', () => {
    expect(consume(codex.turn(later(U), 'hi', [], freshDir()), tools('codex')).progress)
      .toEqual(['I’ll read `a.txt`.', '$ cat a.txt', 'hello'])
  })
  test('pi: the read call and the answer; token updates and thinking are not shown; the reply is the last assistant text', async () => {
    const { progress, parse } = consume(getAdapter('pi').turn(later(U), 'hi', [], freshDir()), tools('pi'))
    expect(progress).toEqual(['→ read a.txt', 'hello'])
    expect((await parse()).reply).toBe('hello')
  })
})

describe('each harness names the model it used', () => {
  const tools = (h: Harness) => result(readFileSync(join(fixtureDir, `${h}-tools.jsonl`), 'utf8'))
  test('claude: its main messages\' model, not a subagent\'s', async () => {
    expect((await consume(getAdapter('claude').turn(later(U), 'hi', [], freshDir()), tools('claude')).parse()).model).toBe('claude-opus-5-5')
    const sub = { type: 'assistant', parent_tool_use_id: 'toolu_1', message: { model: 'claude-haiku-5-5', content: [] } }
    const stream = result(`${tools('claude').stdout}\n${JSON.stringify(sub)}`)
    expect((await consume(getAdapter('claude').turn(later(U), 'hi', [], freshDir()), stream).parse()).model).toBe('claude-opus-5-5')
  })
  test('pi: its assistant messages\' model', async () => {
    expect((await consume(getAdapter('pi').turn(later(U), 'hi', [], freshDir()), tools('pi')).parse()).model).toBe('deepseek-v4-pro')
  })
  test('cursor: the model its run starts with', async () => {
    const stream = cursorStream({ type: 'system', subtype: 'init', model: 'Auto' }, { type: 'assistant', message: { content: [{ type: 'text', text: 'ok' }] } }, cursorResult)
    expect(await consume(cursor.turn(cursor.newSession(), 'hi', [], freshDir()), stream).parse()).toEqual({ reply: 'ok', sessionId: U, model: 'Auto' })
  })
  test('codex: the last turn context in its record of the session, wherever the day folder is', async () => {
    const day = join(process.env.CODEX_HOME!, 'sessions', '2026', '11', '30')
    mkdirSync(day, { recursive: true })
    const context = (model: string) => JSON.stringify({ type: 'turn_context', payload: { model } })
    writeFileSync(join(day, `rollout-2026-11-30T10-00-00-${U}.jsonl`), [context('gpt-old'), '{"type":"event_msg"}', context('gpt-new'), '{"type":"event_msg"}', ''].join('\n'))
    const parse = async (id: string) => {
      const d = freshDir(), t = codex.turn(later(id), 'hi', [], d)
      writeFileSync(join(d, 'last.txt'), 'ok')
      return t.parse(result(''))
    }
    expect(await parse(U)).toEqual({ reply: 'ok', sessionId: U, model: 'gpt-new' })
    expect(await parse(CODEX_THREAD)).toEqual({ reply: 'ok', sessionId: CODEX_THREAD })
  })
})

describe('each harness says where it works', () => {
  test('claude: its init event', () => {
    const t = getAdapter('claude').turn(later(U), 'hi', [], freshDir())
    expect(t.cwd?.()).toBeUndefined()
    consume(t, result(readFileSync(join(fixtureDir, 'claude-tools.jsonl'), 'utf8')))
    expect(t.cwd?.()).toBe('/work')
  })
  test('pi: its session event', () => {
    const t = getAdapter('pi').turn(later(U), 'hi', [], freshDir())
    consume(t, result(readFileSync(join(fixtureDir, 'pi-tools.jsonl'), 'utf8')))
    expect(t.cwd?.()).toBe('/work')
  })
  test('cursor: its init event', () => {
    const t = cursor.turn(cursor.newSession(), 'hi', [], freshDir())
    consume(t, cursorStream({ type: 'system', subtype: 'init', cwd: '/wt', model: 'Auto' }, cursorResult))
    expect(t.cwd?.()).toBe('/wt')
  })
  test('codex: never, since it works where it starts', () => {
    expect(codex.turn(later(U), 'hi', [], freshDir()).cwd).toBeUndefined()
  })
})

describe('tool results and file contents never reach progress', () => {
  const SECRET = 'SECRET-c0ffee'
  const lines = (h: Harness, events: object[]) =>
    events.flatMap((e) => getAdapter(h).turn(later(U), 'hi', [], freshDir()).observe(JSON.stringify(e)))
  test('claude: a tool_result is not shown, and Write/Edit show only the path', () => {
    expect(lines('claude', [
      { type: 'user', message: { content: [{ type: 'tool_result', content: SECRET }] } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'x.txt', content: SECRET } }] } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'x.txt', old_string: SECRET, new_string: SECRET } }] } },
    ])).toEqual(['→ Write x.txt', '→ Edit x.txt'])
  })
  test('codex: command output and finished commands are not shown', () => {
    expect(lines('codex', [
      { type: 'item.completed', item: { type: 'command_execution', command: 'cat s', aggregated_output: SECRET, status: 'completed' } },
      { type: 'item.completed', item: { type: 'reasoning', text: SECRET } },
    ])).toEqual([])
  })
  test('pi: tool results and tool ends are not shown', () => {
    expect(lines('pi', [
      { type: 'message_end', message: { role: 'toolResult', content: [{ type: 'text', text: SECRET }] } },
      { type: 'tool_execution_end', result: { content: [{ type: 'text', text: SECRET }] } },
    ])).toEqual([])
  })
})

test('a progress line is one line of at most 300 characters', () => {
  const [line] = getAdapter('claude').turn(later(U), 'hi', [], dir)
    .observe(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: `a\n\nb ${'x'.repeat(400)}` }] } }))
  expect(line).toHaveLength(300)
  expect(line).toMatch(/^a b x+…$/)
})

test.each([
  [`/bin/zsh -lc 'echo '\\''hi'\\'''`, `$ echo 'hi'`],
  [`/bin/zsh -lc "python3 -c 'print(len(\\"a\\\\n\\"))' \\$HOME"`, `$ python3 -c 'print(len("a\\n"))' $HOME`],
  ['ls -la', '$ ls -la'],
])('codex shows %s without the shell wrapper and with its quoting undone', (command, shown) => {
  expect(codex.turn(later(U), 'hi', [], freshDir())
    .observe(JSON.stringify({ type: 'item.started', item: { type: 'command_execution', command } })))
    .toEqual([shown])
})

test('an adapter reads its harness\'s own sandbox from the options, and says nothing when they turn none on', () => {
  const said = (h: Harness, ...options: string[]) => getAdapter(h).sandbox?.(options, root)
  expect(said('codex', '-s', 'workspace-write')).toBe('workspace-write, network off')
  expect(said('codex', '--sandbox=workspace-write', '-c', 'sandbox_workspace_write.network_access=true')).toBe('workspace-write, network on')
  expect(said('codex', '-s', 'read-only')).toBe('read-only')
  expect(said('codex', '-s', 'danger-full-access')).toBeUndefined()
  expect(said('codex')).toBeUndefined()
  expect(said('codex', '-s', 'read-only', '--dangerously-bypass-approvals-and-sandbox')).toBeUndefined()
  expect(said('claude', '--settings', '{"sandbox":{"enabled":true}}')).toBe('shell commands')
  expect(said('claude', '--settings', '{"sandbox":{"enabled":false}}')).toBeUndefined()
  writeFileSync(join(root, 'sandbox.json'), '{"sandbox":{"enabled":true}}')
  expect(said('claude', '--settings=sandbox.json')).toBe('shell commands')
  expect(said('claude', '--settings', 'missing.json')).toBeUndefined()
  expect(said('claude', '--model', 'haiku')).toBeUndefined()
  expect(said('cursor', '--sandbox', 'enabled')).toBe('enabled')
  expect(said('cursor', '--sandbox', 'disabled')).toBeUndefined()
  expect(said('pi')).toBeUndefined()
})
