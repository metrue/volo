import { existsSync, statSync } from 'node:fs'
import { connect } from 'node:net'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Bridge } from '../src/live/bridge.js'
import { signal } from '../src/live/hooks.js'
import type { Signal } from '../src/live/session.js'

let bridge: Bridge
beforeEach(async () => { bridge = await Bridge.open() })
afterEach(() => {
  bridge.close()
  expect(existsSync(dirname(bridge.socket))).toBe(false)
})

test('an HTTP hook at the secret path is answered at once with an empty 200; any other path is not found', async () => {
  const signals: Signal[] = []
  bridge.listen({ signal: (s) => { signals.push(s) }, channel: () => {} })
  expect(bridge.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/hook$/)
  const res = await fetch(bridge.url, { method: 'POST', body: JSON.stringify({ hook_event_name: 'Stop', prompt_id: 'p1' }) })
  expect([res.status, await res.text()]).toEqual([200, ''])
  expect(signals).toEqual([{ type: 'done', turn: 'p1', reply: '' }])
  expect((await fetch(new URL('/hook', bridge.url), { method: 'POST', body: '{}' })).status).toBe(404)
  expect(signals).toHaveLength(1)
})

test('the socket, only its owner\'s, takes the SessionStart hook\'s signal, kept until someone listens, and holds the channel, which takes deliveries and verdicts', async () => {
  expect([statSync(dirname(bridge.socket)).mode & 0o777, statSync(bridge.socket).mode & 0o777]).toEqual([0o700, 0o600])
  const signals: Signal[] = [], channel: boolean[] = []
  expect(bridge.deliver({ id: 'm1', text: 'hi' })).toBe(false)
  expect(bridge.verdict('abcde', true)).toBe(false)
  const start = signal({ hook_event_name: 'SessionStart', source: 'startup' })
  const hook = connect(bridge.socket, () => hook.end(`${JSON.stringify({ signal: start })}\n`))
  await new Promise((r) => hook.on('close', r))
  bridge.listen({ signal: (s) => { signals.push(s) }, channel: (on) => { channel.push(on) } })
  expect(signals).toEqual([{ type: 'start', fresh: true }])
  const c = connect(bridge.socket, () => c.write(`${JSON.stringify({ channel: true })}\n`))
  const lines = createInterface({ input: c })[Symbol.asyncIterator]()
  await vi.waitFor(() => expect(channel).toEqual([true]))
  expect(bridge.deliver({ id: 'm1', text: 'hi', repeat: true })).toBe(true)
  expect(JSON.parse((await lines.next()).value)).toEqual({ id: 'm1', text: 'hi', repeat: true })
  expect(bridge.verdict('abcde', false)).toBe(true)
  expect(JSON.parse((await lines.next()).value)).toEqual({ verdict: { id: 'abcde', allow: false } })
  c.destroy()
  await vi.waitFor(() => expect(channel).toEqual([true, false]))
})
