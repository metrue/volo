import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { Bridge } from '../src/live/bridge.js'
import extension from '../src/live/pi.js'
import type { Signal } from '../src/live/session.js'

// volo's extension in a fake Pi, its events in the orders Pi 0.83.0 gave them, and the launcher's bridge.
let bridge: Bridge, signals: Signal[] = [], channel: boolean[] = []
beforeAll(async () => {
  bridge = await Bridge.open()
  bridge.listen({ signal: (s) => { signals.push(s) }, channel: (on) => { channel.push(on) } })
})
afterAll(() => bridge.close())

type Handler = (e: object, ctx: object) => void
function pi(o: { mode?: string; idle?: () => boolean } = {}) {
  const on: Record<string, Handler[]> = {}, sent: string[] = [], shutdown = vi.fn()
  const ctx = { mode: o.mode ?? 'tui', cwd: '/work', model: { id: 'deepseek-v4-pro' }, isIdle: o.idle ?? (() => true), shutdown }
  extension({ on: (e: string, h: Handler) => (on[e] ??= []).push(h), sendUserMessage: (t: string) => sent.push(t),
    registerFlag() {}, getFlag: (name: string) => name === 'volo-socket' ? bridge.socket : undefined } as never)
  const emit = (e: string, fields: object = {}) => { for (const h of on[e] ?? []) h(fields, ctx) }
  const user = (text: string) => emit('message_start', { message: { role: 'user', content: [{ type: 'text', text }] } })
  const said = (text: string, stopReason = 'stop', errorMessage?: string) =>
    emit('message_end', { message: { role: 'assistant', content: [{ type: 'text', text }], stopReason, errorMessage } })
  return { emit, user, said, sent, shutdown }
}
const fresh = () => { signals = []; channel = [] }

test('a message volo delivers while Pi is idle is answered by its own turn, with its steps', async () => {
  fresh()
  const p = pi()
  p.emit('session_start', { reason: 'startup' })
  await vi.waitFor(() => expect(signals).toEqual([{ type: 'start', cwd: '/work', fresh: true, model: 'deepseek-v4-pro' }]))
  expect(channel).toEqual([true])
  bridge.deliver({ id: 'm1', text: 'list the files' })
  await vi.waitFor(() => expect(p.sent).toEqual(['list the files']))
  p.emit('agent_start')
  p.user('list the files')
  p.emit('tool_call', { toolName: 'bash', input: { command: 'ls' } })
  p.said('a.txt')
  p.emit('agent_end')
  p.emit('agent_settled')
  await vi.waitFor(() => expect(signals).toHaveLength(4))
  const [, prompt, tool, stop] = signals as Array<{ turn: string }>
  expect(prompt).toEqual({ type: 'prompt', turn: expect.any(String), text: 'list the files', message: 'm1' })
  expect(tool).toEqual({ type: 'tool', turn: prompt.turn, line: '→ bash ls' })
  expect(stop).toEqual({ type: 'done', turn: prompt.turn, reply: 'a.txt' })
  p.emit('session_shutdown', { reason: 'quit' })
  await vi.waitFor(() => expect(signals.at(-1)).toEqual({ type: 'end' }))
  expect(p.shutdown).not.toHaveBeenCalled()
})

test('a message that comes during a run waits for the run to settle, and a settling with no end before it ends nothing', async () => {
  fresh()
  const p = pi()
  p.emit('session_start', { reason: 'new' })
  await vi.waitFor(() => expect(signals).toHaveLength(1))
  p.emit('agent_start')
  p.user('typed in the terminal')
  bridge.deliver({ id: 'm2', text: 'from the chat' })
  p.emit('agent_settled')
  await new Promise((r) => setTimeout(r, 50))
  expect(p.sent).toEqual([])
  p.user('typed again')
  p.said('second answer')
  p.emit('agent_end')
  p.emit('agent_settled')
  expect(p.sent).toEqual(['from the chat'])
  await vi.waitFor(() => expect(signals).toHaveLength(5))
  const [, first, firstEnd, second, secondEnd] = signals as Array<{ turn: string }>
  expect([first, firstEnd]).toEqual([{ type: 'prompt', turn: first.turn, text: 'typed in the terminal' }, { type: 'done', turn: first.turn, reply: '' }])
  expect([second, secondEnd]).toEqual([{ type: 'prompt', turn: second.turn, text: 'typed again' }, { type: 'done', turn: second.turn, reply: 'second answer' }])
  expect(second.turn).not.toBe(first.turn)
  p.emit('session_shutdown', { reason: 'quit' })
  await vi.waitFor(() => expect(signals.at(-1)).toEqual({ type: 'end' }))
})

test('outside the terminal UI the extension joins nothing', async () => {
  fresh()
  const p = pi({ mode: 'print' })
  p.emit('session_start', { reason: 'startup' })
  await new Promise((r) => setTimeout(r, 50))
  expect([signals, channel]).toEqual([[], []])
})

test('a run stopped with Esc, or failed, ends its turn so; Pi ends once volo pi is gone', async () => {
  fresh()
  const p = pi()
  p.emit('session_start', { reason: 'reload' })
  await vi.waitFor(() => expect(signals).toEqual([{ type: 'start', cwd: '/work', fresh: false, model: 'deepseek-v4-pro' }]))
  for (const [stopReason, errorMessage] of [['aborted'], ['error', '400: no such model']]) {
    p.emit('agent_start')
    p.user('go')
    p.said('', stopReason, errorMessage)
    p.emit('agent_end')
    p.emit('agent_settled')
  }
  await vi.waitFor(() => expect(signals).toHaveLength(5))
  expect(signals.slice(1).map((s) => { const { turn, ...rest } = s as { turn: string }; return rest })).toEqual([
    { type: 'prompt', text: 'go' }, { type: 'done', error: 'stopped in the terminal' }, { type: 'prompt', text: 'go' },
    { type: 'done', error: '400: no such model' }])
  bridge.close()
  await vi.waitFor(() => expect(p.shutdown).toHaveBeenCalled())
})
