import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Bridge } from '../src/live/bridge.js'
import { addHooks, Cursor, dropHooks } from '../src/live/cursor.js'
import type { Signal } from '../src/live/session.js'

// volo's hook script run as Cursor runs it, one process for each event, and the layer in front of the session, given the
// events in the orders Cursor CLI 2026.12.15 gave them.
const script = fileURLToPath(new URL('../src/live/followup.ts', import.meta.url))
let bridge: Bridge, cursor: Cursor, signals: Signal[], channel: boolean[], dir: string
beforeEach(async () => {
  bridge = await Bridge.open()
  cursor = new Cursor(bridge)
  signals = []
  channel = []
  cursor.listen({ signal: (s) => { signals.push(s) }, channel: (on) => { channel.push(on) } })
  dir = mkdtempSync(join(tmpdir(), 'volo-cursor-'))
})
afterEach(() => {
  bridge.close()
  rmSync(dir, { recursive: true, force: true })
})

type Hook = { child: ChildProcess; answer: Promise<unknown> }
function hook(event: string, fields: object = {}): Hook {
  const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', script, bridge.socket], { stdio: ['pipe', 'pipe', 'inherit'] })
  let out = ''
  child.stdout!.on('data', (d) => { out += d })
  child.stdin!.end(JSON.stringify({ conversation_id: 'c1', model: 'default', user_email: 'someone@example.com', hook_event_name: event, ...fields }))
  return { child, answer: new Promise((resolve) => child.on('close', () => resolve(out && JSON.parse(out)))) }
}
// A hook that answers at once, as every one but the stop hook does.
const told = (event: string, fields: object = {}) => hook(event, fields).answer
// Each hook is a Node process of its own, which a busy machine is slow to start.
const soon = (check: () => void) => vi.waitFor(check, { timeout: 10_000 })

async function started() {
  await told('sessionStart', { workspace_roots: ['/work'] })
  await soon(() => expect(signals).toEqual([{ type: 'start', fresh: true, cwd: '/work' }]))
}

// A typed turn with no tool, ended by its stop hook, which then waits.
async function typed(turn: string, prompt: string, reply: string): Promise<Hook> {
  expect(await told('beforeSubmitPrompt', { generation_id: turn, prompt })).toEqual({})
  await told('afterAgentResponse', { generation_id: turn, text: reply })
  const stop = hook('stop', { generation_id: turn, status: 'completed', loop_count: 0 })
  await soon(() => expect(signals.at(-1)).toEqual({ type: 'done', turn, reply }))
  return stop
}

test('each hook tells volo only the fields it uses, never the account\'s email, and no more of a tool\'s input than a line', async () => {
  const taken: Array<Record<string, unknown>> = []
  bridge.takeHooks((h, from) => { taken.push(h); from.end() })
  const input = { path: 'a', contents: 'x'.repeat(5000), lines: [1, 2] }
  expect(await told('preToolUse', { generation_id: 'g1', tool_name: 'Write', tool_input: input, cursor_version: 'x' })).toEqual({})
  expect(taken).toEqual([{ hook_event_name: 'preToolUse', conversation_id: 'c1', model: 'default', generation_id: 'g1', tool_name: 'Write',
    tool_input: { path: 'a', contents: 'x'.repeat(300), lines: [1, 2] } }])
})

test('a message\'s turn begins at its first thought, whose id is the turn\'s with a number after it', async () => {
  await started()
  const stop = await typed('5bf0005a-0f1e-4c2b-9a3d-1234567890ab', 'Reply with just the word: one', 'one')
  await soon(() => expect(channel).toEqual([true]))
  expect(cursor.deliver({ id: 'm1', text: 'Write a long story' })).toBe(true)
  expect(await stop.answer).toEqual({ followup_message: 'Write a long story' })
  await told('afterAgentThought', { generation_id: 'c7b424ab-1111-4c2b-9a3d-1234567890ab-0-it3e', text: 'The user wants a story' })
  await soon(() => expect(signals.at(-1)).toEqual({ type: 'prompt', turn: 'c7b424ab-1111-4c2b-9a3d-1234567890ab', text: 'Write a long story',
    message: 'm1' }))
})

test('no message goes in before the first turn; its stop then waits, and a second stop for that turn is let go at once', async () => {
  await started()
  expect(cursor.deliver({ id: 'm0', text: 'too early' })).toBe(false)
  await typed('g1', 'Reply with just the word: one', 'one')
  await soon(() => expect(channel).toEqual([true]))
  expect(signals.slice(1, 2)).toEqual([{ type: 'prompt', turn: 'g1', text: 'Reply with just the word: one' }])
  const waiting = hook('stop', { generation_id: 'g1', status: 'completed' })
  expect(await waiting.answer).toEqual({})
  await soon(() => expect(channel).toEqual([true]))
})

test('the waiting hook hands Cursor the message as its follow-up, and the turn with no prompt typed answers it', async () => {
  await started()
  const stop = await typed('g1', 'Reply with just the word: one', 'one')
  await soon(() => expect(channel).toEqual([true]))
  expect(cursor.deliver({ id: 'm1', text: 'Reply with just the word: two' })).toBe(true)
  expect(await stop.answer).toEqual({ followup_message: 'Reply with just the word: two' })
  expect(cursor.deliver({ id: 'm2', text: 'no hook waits' })).toBe(false)
  await told('afterAgentResponse', { generation_id: 'g2', text: 'two' })
  hook('stop', { generation_id: 'g2', status: 'completed', loop_count: 1 })
  await soon(() => expect(signals.slice(-2)).toEqual([
    { type: 'prompt', turn: 'g2', text: 'Reply with just the word: two', message: 'm1' }, { type: 'done', turn: 'g2', reply: 'two' }]))
})

test('a prompt typed while a hook waits lets it go; the reply is the answer after the turn\'s last tool call, from the transcript', async () => {
  await started()
  const waiting = await typed('g1', 'Reply with just the word: one', 'one')
  const transcript = join(dir, 't.jsonl')
  writeFileSync(transcript, [
    { role: 'user', message: { content: [{ type: 'text', text: 'Reply with just the word: one' }] } },
    { role: 'assistant', message: { content: [{ type: 'text', text: 'one' }] } },
    { role: 'user', message: { content: [{ type: 'text', text: '<user_query>\nRead notes.txt and reply with just its fifth word\n</user_query>' }] } },
    { role: 'assistant', message: { content: [{ type: 'text', text: "I'll read `notes.txt` and reply with only its fifth word." },
      { type: 'tool_use', name: 'Read', input: { path: '/work/notes.txt' } }] } },
    { role: 'assistant', message: { content: [{ type: 'text', text: 'apricot' }] } },
    { type: 'turn_ended', status: 'success' },
  ].map((l) => JSON.stringify(l)).join('\n'))
  await told('beforeSubmitPrompt', { generation_id: 'g3', prompt: 'Read notes.txt and reply with just its fifth word' })
  expect(await waiting.answer).toEqual({})
  await told('preToolUse', { generation_id: 'g3', tool_name: 'Read', tool_input: { file_path: '/work/notes.txt' } })
  await told('afterAgentResponse', { generation_id: 'g3', text: "I'll read `notes.txt` and reply with only its fifth word.apricot" })
  hook('stop', { generation_id: 'g3', status: 'completed', transcript_path: transcript })
  await soon(() => expect(signals.at(-1)).toEqual({ type: 'done', turn: 'g3', reply: 'apricot' }))
  expect(signals.slice(-3, -1)).toEqual([{ type: 'prompt', turn: 'g3', text: 'Read notes.txt and reply with just its fifth word' },
    { type: 'tool', turn: 'g3', line: '→ Read /work/notes.txt' }])
})

test('a prompt queued during a turn is its own turn next: the stop before it does not wait, so no message can go in first', async () => {
  await started()
  await told('beforeSubmitPrompt', { generation_id: 'g1', prompt: 'Write the numbers from 1 to 60' })
  await told('beforeSubmitPrompt', { generation_id: 'g2', prompt: 'Reply with just the word: queued' })
  await told('afterAgentResponse', { generation_id: 'g1', text: '1\n2\n3' })
  expect(await hook('stop', { generation_id: 'g1', status: 'completed' }).answer).toEqual({})
  expect(cursor.deliver({ id: 'm1', text: 'not now' })).toBe(false)
  await told('afterAgentResponse', { generation_id: 'g2', text: 'queued' })
  hook('stop', { generation_id: 'g2', status: 'completed' })
  await soon(() => expect(signals.slice(1)).toEqual([
    { type: 'prompt', turn: 'g1', text: 'Write the numbers from 1 to 60' }, { type: 'done', turn: 'g1', reply: '1\n2\n3' },
    { type: 'prompt', turn: 'g2', text: 'Reply with just the word: queued' }, { type: 'done', turn: 'g2', reply: 'queued' }]))
  await soon(() => expect(channel).toEqual([true]))
})

test('Esc gives two stops, in either order: the turn is stopped in the terminal, and no message goes in until a turn runs there', async () => {
  await started()
  await typed('g0', 'Reply with just the word: one', 'one')
  await told('beforeSubmitPrompt', { generation_id: 'g1', prompt: 'Write a 400 word story about a lighthouse' })
  const error = hook('stop', { generation_id: 'g1', status: 'error' })
  await new Promise((r) => setTimeout(r, 100))
  expect(await hook('stop', { generation_id: 'g1', status: 'aborted' }).answer).toEqual({})
  expect(await error.answer).toEqual({})
  await soon(() => expect(signals.at(-1)).toEqual({ type: 'done', turn: 'g1', error: 'stopped in the terminal' }))
  expect(signals.map((s) => s.type)).toEqual(['start', 'prompt', 'done', 'prompt', 'done'])
  expect(channel).toEqual([true, false])
  expect(cursor.deliver({ id: 'm1', text: 'Reply with just the word: after' })).toBe(false)
  const stop = await typed('g2', 'Reply with just the word: back', 'back')
  await soon(() => expect(channel).toEqual([true, false, true]))
  expect(cursor.deliver({ id: 'm1', text: 'Reply with just the word: after' })).toBe(true)
  expect(await stop.answer).toEqual({ followup_message: 'Reply with just the word: after' })
})

test('/new is told at the new chat\'s first hook, and the session keeps taking messages there', async () => {
  await started()
  await typed('g1', 'Reply with just the word: typed', 'typed')
  await told('beforeSubmitPrompt', { conversation_id: 'c2', generation_id: 'g2', prompt: 'Reply with just the word: fresh' })
  await soon(() => expect(signals.slice(-2)).toEqual([{ type: 'start', fresh: true },
    { type: 'prompt', turn: 'g2', text: 'Reply with just the word: fresh' }]))
  await told('afterAgentResponse', { conversation_id: 'c2', generation_id: 'g2', text: 'fresh' })
  const stop = hook('stop', { conversation_id: 'c2', generation_id: 'g2', status: 'completed' })
  await soon(() => expect(signals.at(-1)).toEqual({ type: 'done', turn: 'g2', reply: 'fresh' }))
  expect(cursor.deliver({ id: 'm1', text: 'Reply with just the word: after' })).toBe(true)
  expect(await stop.answer).toEqual({ followup_message: 'Reply with just the word: after' })
  await told('sessionEnd', { generation_id: 'c1' })
  await soon(() => expect(signals.at(-1)).toEqual({ type: 'end' }))
})

test('a waiting hook that ends without volo letting it go, at its timeout say, leaves the session with none until the next stop', async () => {
  await started()
  const stop = await typed('g1', 'Reply with just the word: one', 'one')
  stop.child.kill('SIGTERM')
  await soon(() => expect(channel).toEqual([true, false]))
  expect(cursor.deliver({ id: 'm1', text: 'lost' })).toBe(false)
  await typed('g2', 'Reply with just the word: back', 'back')
  await soon(() => expect(channel).toEqual([true, false, true]))
})

test('volo\'s entries in the project\'s hooks file go in beside yours and come out again, leaving the file as it was', () => {
  const file = join(dir, '.cursor', 'hooks.json')
  expect(addHooks(dir)).toBe(true)
  const mine = { command: 'true', volo: true }
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, hooks: { beforeSubmitPrompt: [mine], preToolUse: [mine],
    afterAgentThought: [mine], afterAgentResponse: [mine], stop: [mine] } })
  expect(addHooks(dir)).toBe(false)
  dropHooks(dir)
  expect(existsSync(join(dir, '.cursor'))).toBe(false)

  const yours = { version: 1, hooks: { stop: [{ command: 'say done' }], afterFileEdit: [{ command: 'npm run lint' }] } }
  mkdirSync(join(dir, '.cursor'))
  writeFileSync(file, JSON.stringify(yours))
  writeFileSync(join(dir, '.cursor', 'rules.md'), '')
  expect(addHooks(dir)).toBe(true)
  expect(JSON.parse(readFileSync(file, 'utf8')).hooks.stop).toEqual([{ command: 'say done' }, mine])
  dropHooks(dir)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(yours)
  dropHooks(dir)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(yours)

  writeFileSync(file, '{ not json')
  expect(() => addHooks(dir)).toThrow(`${file} is not valid JSON`)
})
