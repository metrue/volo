import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { channelSpecs } from '../src/channels/index.js'
import { main } from '../src/cli.js'
import type { Io } from '../src/commands/command.js'
import type { ReplyBody } from '../src/protocol/types.js'
import { registerWorker, workerRecords } from '../src/servers/local.js'
import { readAgent, writeAgent } from '../src/state/agents.js'

// What the channel module below was made with and given, for the test to read.
type Seen = { made: unknown[]; replies: Array<{ mid: string; body: ReplyBody }> }
const seen = (globalThis as { channelTest?: Seen })
// A channel with one message, which then waits for none; it keeps no copies and has no files.
const MODULE = `export default ({ value, agent }) => {
  const t = globalThis.channelTest
  t.made.push({ value, agent })
  let sent = false
  return { name: 'folder',
    listen: ({ onAnswer }) => ({ replaced: new AbortController().signal, progress: async () => {}, note() {}, asks() {}, close() {},
      async next() { onAnswer(); if (sent) return new Promise(() => {}); sent = true; return { id: 'm1', text: 'hi', status: 'queued', createdAt: 1 } } }),
    async reply(mid, body) { t.replies.push({ mid, body }) } }
}`

let home: string, work: string, bin: string
const made: string[] = []
const tmp = (p: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), p))); made.push(d); return d }
beforeEach(() => {
  home = tmp('volo-c-')
  process.env.VOLO_HOME = home
  work = tmp('volo-cw-')
  bin = tmp('volo-cb-')
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\n')
  chmodSync(join(bin, 'claude'), 0o755)
  seen.channelTest = { made: [], replies: [] }
})
afterEach(() => { delete process.env.VOLO_HOME; for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }) })

function io() {
  const out: string[] = [], err: string[] = [], records: unknown[] = []
  let localAsked = false
  const io: Io = { stdout: (s) => { out.push(s) }, stderr: (s) => { err.push(s) }, isTTY: false, env: { PATH: bin },
    localServer: async () => { localAsked = true; return { problem: 'no local server in this test' } },
    // The turn answers, and the session then ends, so the worker stops once its reply is given.
    processes: () => (onEvent) => ({ close() {}, async send() {
      records.push(...workerRecords())
      setTimeout(() => onEvent({ type: 'ended', reason: 'the test is over' }))
      return { exitCode: 0, reply: 'hello', stderr: '' }
    } }) }
  return { io, out: () => out.join(''), err: () => err.join(''), records, localAsked: () => localAsked }
}

const up = (...channels: string[]) => ['up', 'claude', '--watch', '--name', 'rev', '--machine', 'air', '--cwd', work,
  ...channels.flatMap((c) => ['--channel', c])]

test('channels are named one by one or with commas, each with what follows its "="', () => {
  expect(channelSpecs(['slack=http://bot:8787,volo', './folder.js=/in=box', ''])).toEqual(
    [{ name: 'slack', value: 'http://bot:8787' }, { name: 'volo' }, { name: './folder.js', value: '/in=box' }])
  expect(channelSpecs()).toEqual([])
})

test('an agent on a channel module alone takes its message there and replies there, with no server and no local server', async () => {
  writeFileSync(join(work, 'folder.mjs'), MODULE)
  const t = io()
  expect(await main(up('./folder.mjs=inbox'), t.io)).toBe(0)
  expect(seen.channelTest!.made).toEqual([{ value: 'inbox', agent: { id: 'rev-air', name: 'rev', address: 'rev@air', cwd: work } }])
  expect(seen.channelTest!.replies).toEqual([{ mid: 'm1', body: { exitCode: 0, reply: 'hello', stderr: '' } }])
  expect(t.localAsked()).toBe(false)
  expect(t.out()).toContain('agent:  rev@air')
  expect(t.out()).toContain('channel: ./folder.mjs=inbox\n')
  expect(t.out()).not.toContain('in the chat')
  expect(t.out()).toContain('Claude Code is refused what its settings do not allow: none of its channels shows its prompts.\n')
  expect(t.records).toMatchObject([{ id: 'rev-air', local: false }])
  expect(readAgent('rev-air')).toMatchObject({ links: {}, channels: ['./folder.mjs=inbox'] })
})

test('a channel volo does not have and no package gives is refused with its name, before anything starts', async () => {
  const t = io()
  expect(await main(up('nope'), t.io)).toBe(2)
  expect(t.err()).toContain('--channel nope: volo-channel-nope could not be loaded')
  expect(readAgent('rev-air')).toBeUndefined()
})

test('a module whose default export makes no channel is refused', async () => {
  writeFileSync(join(work, 'bad.mjs'), 'export default 1')
  const t = io()
  expect(await main(up('./bad.mjs'), t.io)).toBe(2)
  expect(t.err()).toContain("--channel ./bad.mjs: its module's default export is not a function that makes a channel")
})

test('volo is the agent\'s servers: named beside a channel, it is put on them, and serves the channel while they fail', async () => {
  writeFileSync(join(work, 'folder.mjs'), MODULE)
  const t = io()
  expect(await main(up('volo', './folder.mjs'), t.io)).toBe(0)
  expect(t.localAsked()).toBe(true)
  expect(t.err()).toContain('The local address is not served: no local server in this test')
  expect(seen.channelTest!.replies).toHaveLength(1)
})

test('ls shows an agent on channels alone online while its worker runs here, then stopped; rm removes it with no server', async () => {
  writeAgent({ id: 'rev-air', address: 'rev@air', harness: 'claude', started: true, cwd: work, links: {}, channels: ['slack=http://bot:8787'] })
  const forget = registerWorker({ id: 'rev-air', local: false })
  const t = io()
  expect(await main(['ls', '--json'], t.io)).toBe(0)
  expect(JSON.parse(t.out())).toMatchObject([{ address: 'rev@air', status: 'online', links: [{ link: 'slack', state: 'online', chat: 'http://bot:8787' }] }])
  forget()
  const after = io()
  expect(await main(['ls', 'rev@air', '--json'], after.io)).toBe(0)
  expect(JSON.parse(after.out())).toMatchObject({ status: 'stopped' })
  const rm = io()
  expect(await main(['rm', 'rev@air'], rm.io)).toBe(0)
  expect(rm.out()).toBe('Removed rev@air\n')
  expect(readAgent('rev-air')).toBeUndefined()
})
