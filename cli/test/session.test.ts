import { expect, test } from 'vitest'
import type { Delivery, Edges, Listener } from '../src/live/bridge.js'
import { CLAUDE, signal, type Hook } from '../src/live/hooks.js'
import { BUSY, HELD, live } from '../src/live/session.js'
import type { Event, Reply } from '../src/worker/turn.js'

// A session driven by hand, online unless told otherwise: the hooks Claude Code would call, the channel connecting,
// and what volo hands it.
function session(o: { messagesOnly?: boolean; waitingMs?: number; online?: boolean } = {}) {
  const delivered: Delivery[] = [], events: Event[] = [], verdicts: Array<[string, boolean]> = []
  let exit = (_reason: string) => {}
  const exited = new Promise<string>((r) => { exit = r })
  let on: Listener | undefined
  const bridge: Edges = { listen: (l) => { on = l }, deliver: (d) => { delivered.push(d); return true },
    verdict: (id, allow) => { verdicts.push([id, allow]); return true } }
  const runner = live(bridge, { texts: CLAUDE, messagesOnly: o.messagesOnly ?? false, exited, waitingMs: o.waitingMs ?? 50 })((e) => { events.push(e) })
  const channel = (connected: boolean) => on!.channel(connected)
  const hook = (hook_event_name: string, fields: Hook = {}) => on!.signal(signal({ hook_event_name, session_id: 's1', ...fields }))
  const online = () => { hook('SessionStart', { source: 'startup', model: 'claude-haiku-5-5', cwd: '/work' }); channel(true) }
  const typed = (prompt_id: string, prompt: string) => hook('UserPromptSubmit', { prompt_id, prompt })
  const fromVolo = (prompt_id: string, id: string, repeat = false) =>
    typed(prompt_id, `<channel source="volo" message_id="${id}"${repeat ? ' repeat="true"' : ''}>\nhi\n</channel>`)
  const send = (text = 'x') => runner.send({ id: 'm1', text })
  const stop = (prompt_id: string, last_assistant_message: string) => hook('Stop', { prompt_id, last_assistant_message })
  const of = <T extends Event['type']>(type: T) => events.filter((e): e is Extract<Event, { type: T }> => e.type === type)
  // A prompt as Claude Code makes it: the hook names the call, then the channel the prompt.
  const ask = (id: string, tool = 'Bash', tool_input: unknown = { command: id }, prompt_id = 'p1') => {
    hook('PermissionRequest', { prompt_id, tool_name: tool, tool_input })
    on!.signal({ type: 'ask', ask: { id, tool, text: `use ${tool}` } })
  }
  if (o.online ?? true) online()
  return { runner, channel, hook, send, stop, typed, fromVolo, ask, delivered, verdicts, events, of, exit,
    notes: () => of('note').map((e) => e.text), steps: () => of('step').map((e) => e.line),
    asks: () => of('asks').map((e) => e.asks.map((a) => a.id)) }
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
const ok = (reply: string): Reply => ({ exitCode: 0, reply, stderr: '', model: 'claude-haiku-5-5' })
const failed = (error: string): Reply => ({ exitCode: null, reply: '', stderr: '', error })

test('it takes messages only once the first SessionStart came through the hook and the channel connected, saying why until then', () => {
  const s = session({ online: false })
  s.channel(true)
  s.hook('SessionStart', { source: 'startup', cwd: '/work' })
  s.channel(false)
  expect(s.notes()).toEqual([CLAUDE.starting, null, CLAUDE.channelStopped])
  const t = session({ online: false })
  t.hook('SessionStart', { source: 'startup' })
  expect(t.notes()).toEqual([CLAUDE.starting, CLAUDE.noChannel])
  expect(t.of('line').map((e) => e.text)).toEqual(['new Claude Code session'])
  expect(t.of('folder')).toEqual([])
})

test('a message while idle goes in, shows its own turn\'s steps, and gets the answer with the model', async () => {
  const s = session()
  const reply = s.send('look')
  expect(s.delivered).toEqual([{ id: 'm1', text: 'look' }])
  s.fromVolo('p1', 'm1')
  s.hook('PreToolUse', { prompt_id: 'p1', tool_name: 'Read', tool_input: { file_path: 'a.ts' } })
  s.hook('PreToolUse', { prompt_id: 'other', tool_name: 'Bash', tool_input: { command: 'ls' } })
  s.hook('PermissionRequest', { prompt_id: 'p1', tool_name: 'Bash' })
  s.stop('p1', 'done')
  expect(await reply).toEqual(ok('done'))
  expect(s.steps()).toEqual(['→ Read a.ts', 'asks to use Bash'])
  expect(s.of('folder')).toEqual([{ type: 'folder', path: '/work' }])
})

test('a cd during a message\'s turn moves the folder only once the turn is over, so its files stay put', async () => {
  const s = session()
  const reply = s.send('look')
  s.fromVolo('p1', 'm1')
  s.hook('CwdChanged', { prompt_id: 'p1', cwd: '/work/sub' })
  s.hook('PreToolUse', { prompt_id: 'p1', cwd: '/work/sub', tool_name: 'Bash', tool_input: { command: 'pwd' } })
  s.stop('p1', 'done')
  expect(await reply).toEqual(ok('done'))
  expect(s.of('folder')).toEqual([{ type: 'folder', path: '/work' }])
  void s.send('next')
  expect(s.of('folder')).toEqual([{ type: 'folder', path: '/work' }, { type: 'folder', path: '/work/sub' }])
})

test('a turn typed in the terminal is copied once it ends, and a message sent meanwhile is held, then goes in', async () => {
  const s = session()
  s.typed('t1', 'why?')
  const reply = s.send('later')
  expect(s.delivered).toEqual([])
  expect(s.steps()).toEqual([HELD])
  s.hook('PermissionRequest', { prompt_id: 't1', tool_name: 'Bash' })
  s.stop('t1', 'because')
  expect(s.of('terminal')).toEqual([{ type: 'terminal', id: 't1', text: 'why?', createdAt: expect.any(Number), reply: ok('because') }])
  expect(s.steps().at(-1)).toBe('asks to use Bash')
  expect(s.delivered).toEqual([{ id: 'm1', text: 'later' }])
  s.fromVolo('p2', 'm1')
  s.stop('p2', 'done')
  expect(await reply).toEqual(ok('done'))
})

test('with --messages-only nothing typed is copied, the line says so, and a typed turn\'s permission prompt stays in the terminal', () => {
  const s = session({ messagesOnly: true })
  s.typed('t1', 'secret')
  void s.send()
  s.ask('aaaaa', 'Bash', {}, 't1')
  s.stop('t1', 'ok')
  expect(s.of('terminal')).toEqual([])
  expect(s.of('line').map((e) => e.text)).toEqual(['new Claude Code session; turns typed in its terminal stay there'])
  expect(s.steps()).toEqual([HELD])
  expect(s.asks()).toEqual([])
})

test('a turn\'s permission prompts go to the chat; the owner\'s verdict goes to the session, and the prompt closes once answered, its own call runs or its turn is over', async () => {
  const s = session()
  const reply = s.send('build')
  s.fromVolo('p1', 'm1')
  s.ask('aaaaa')
  s.ask('bbbbb')
  s.runner.decide!('nopes', true)
  s.runner.decide!('aaaaa', false)
  s.runner.decide!('aaaaa', true)
  s.hook('PostToolUse', { prompt_id: 'p1', tool_name: 'Bash', tool_input: { command: 'other' } })
  s.hook('PostToolUse', { prompt_id: 'p1', tool_name: 'Bash', tool_input: { command: 'bbbbb' } })
  s.ask('ccccc', 'Edit')
  expect(s.verdicts).toEqual([['aaaaa', false]])
  expect(s.steps()).toEqual(['asks to use Bash', 'asks to use Bash', 'denied from the chat: Bash', 'asks to use Edit'])
  s.stop('p1', 'done')
  expect(await reply).toEqual(ok('done'))
  expect(s.asks()).toEqual([['aaaaa'], ['aaaaa', 'bbbbb'], ['bbbbb'], [], ['ccccc'], []])
  s.typed('t1', 'mine')
  s.ask('ddddd', 'Bash', {}, 't1')
  s.channel(false)
  expect(s.asks().slice(-2)).toEqual([['ddddd'], []])
})

test('a message attached to a turn under way lost the race: it goes in once more as a repeat, and fails if that misses too', async () => {
  const s = session()
  const reply = s.send()
  s.typed('t1', 'mine')
  s.fromVolo('t1', 'm1')
  s.stop('t1', 'ok')
  expect(s.delivered).toEqual([{ id: 'm1', text: 'x' }, { id: 'm1', text: 'x', repeat: true }])
  expect(s.steps()).toEqual([BUSY])
  s.typed('t2', 'again')
  s.fromVolo('t2', 'm1', true)
  expect(await reply).toEqual(failed('the session was busy; send it again'))
})

test('a repeat that starts its own turn is answered', async () => {
  const s = session()
  const reply = s.send()
  s.typed('t1', 'mine')
  s.fromVolo('t1', 'm1')
  s.stop('t1', 'ok')
  s.fromVolo('p2', 'm1', true)
  s.stop('p2', 'm1 was already done')
  expect(await reply).toEqual(ok('m1 was already done'))
})

test.each([
  ['StopFailure', { error: 'model_not_found', last_assistant_message: 'There\'s an issue with the selected model' }, 'There\'s an issue with the selected model'],
  ['Interrupt', { source: 'user', via: 'terminal' }, 'stopped in the terminal'],
  ['Notification', { notification_type: 'idle_prompt' }, 'the session stopped without an answer'],
  ['SessionEnd', { reason: 'clear' }, 'the session ended'],
])('a turn that ends with %s fails its message with why', async (event, fields, error) => {
  const s = session()
  const reply = s.send()
  s.fromVolo('p1', 'm1')
  s.hook(event, { prompt_id: 'p1', ...fields })
  expect(await reply).toEqual(failed(error))
})

test('the channel stopping as the session ends is no news until a session starts without it', () => {
  const s = session()
  s.hook('SessionEnd', { reason: 'clear' })
  s.channel(false)
  expect(s.notes().at(-1)).toBe(null)
  s.hook('SessionStart', { source: 'clear' })
  expect(s.notes().at(-1)).toBe(CLAUDE.channelStopped)
  s.channel(true)
  expect(s.notes().at(-1)).toBe(null)
})

test('a new prompt ends the turn before it, and /clear marks a new session but /compact does not', async () => {
  const s = session()
  const reply = s.send()
  s.fromVolo('p1', 'm1')
  s.typed('t2', 'next')
  expect(await reply).toEqual(failed('the session stopped without an answer'))
  s.hook('SessionStart', { source: 'compact' })
  s.hook('SessionStart', { source: 'clear' })
  expect(s.of('line')).toHaveLength(2)
})

test('a delivery no turn takes up is made once and waits, the chat says why, and its late turn answers it', async () => {
  const s = session({ waitingMs: 30 })
  const reply = s.send()
  await tick(100)
  expect(s.delivered).toEqual([{ id: 'm1', text: 'x' }])
  expect(s.steps()).toEqual([CLAUDE.waiting])
  expect(s.notes().at(-1)).toBe(null)
  s.fromVolo('p1', 'm1')
  s.stop('p1', 'late')
  expect(await reply).toEqual(ok('late'))
})

test('a delivery waiting behind a typed turn gets no waiting step while that turn runs', async () => {
  const s = session({ waitingMs: 30 })
  const reply = s.send()
  s.typed('t1', 'long')
  await tick(60)
  expect(s.delivered).toHaveLength(1)
  expect(s.steps()).toEqual([])
  s.stop('t1', 'ok')
  s.fromVolo('p2', 'm1')
  s.stop('p2', 'done')
  expect(await reply).toEqual(ok('done'))
})

test('a turn your own Stop hook makes go on is copied as its next part, and its message is answered at the first Stop', async () => {
  const s = session()
  const reply = s.send('do it')
  s.fromVolo('p1', 'm1')
  s.stop('p1', 'first')
  expect(await reply).toEqual(ok('first'))
  s.hook('PreToolUse', { prompt_id: 'p1', tool_name: 'Bash', tool_input: { command: 'ls' } })
  s.stop('p1', 'more')
  expect(s.of('terminal')).toEqual([{ type: 'terminal', id: 'p1-1', text: 'do it', createdAt: expect.any(Number), reply: ok('more') }])
})

test('when claude exits, the message in flight fails and the runner reports the end', async () => {
  const s = session()
  const reply = s.send()
  s.fromVolo('p1', 'm1')
  s.exit('claude exited (0)')
  expect(await reply).toEqual(failed('the session ended'))
  await tick()
  expect(s.of('ended')).toEqual([{ type: 'ended', reason: 'claude exited (0)' }])
})

test('close lets go: the message in flight is answered with nothing', async () => {
  const s = session()
  const reply = s.send()
  s.runner.close()
  expect(await reply).toBeUndefined()
})
