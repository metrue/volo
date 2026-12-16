import { env } from 'cloudflare:workers'
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { expect, test } from 'vitest'
import type { Message } from '../../protocol/types'
import type { Agent } from '../src/agent/agent'
import { Store } from '../src/agent/store'
import { PAGE_BUILD } from '../src/pages/agent'
import { frames, handed, progress, ready, upgrade, workerHeaders } from './frames'

const ns = (env as unknown as { AGENT: DurableObjectNamespace<Agent> }).AGENT
const reg = { id: 'a-b', address: 'a@b', harness: 'claude' } as const

async function fresh() {
  const stub = ns.get(ns.newUniqueId())
  return { stub, ...(await registerOk(stub)) }
}
const ok = (r: Awaited<ReturnType<Agent['enqueue']>>): Message => {
  if (!r.ok) throw new Error(r.error)
  return r.message
}
const tick = () => new Promise((r) => setTimeout(r, 50))
const registerOk = async (stub: DurableObjectStub<Agent>, i: Parameters<Agent['register']>[0] = reg) => {
  const r = await stub.register(i)
  if ('conflict' in r) throw new Error('conflict')
  return r
}
const finish = { exitCode: 0, reply: 'r', stderr: '' }

// A new worker, on a socket opened on the agent itself, says ready and is handed the oldest queued message.
const take = async (stub: DurableObjectStub<Agent>, token: string) =>
  handed(frames(await stub.fetch(new Request('https://server.test/agents/a-b/connect', { headers: workerHeaders(token) }))))

type Frame = { rev: number; messages: Message[]; status?: unknown }
// A viewer's socket opened on the agent itself: a chat's (whose session the route checks) or a page's.
const viewer = async (stub: DurableObjectStub<Agent>, since: number | null, path = '/d/workers/a-b/feed') =>
  frames(await stub.fetch(new Request(`https://server.test${path}?since=${since ?? ''}&build=${PAGE_BUILD}`, upgrade)))
const view = async (stub: DurableObjectStub<Agent>, since: number | null) => (await viewer(stub, since)).json<Frame>()

test('register creates credentials, stores only hashes, and returns both', async () => {
  const { stub, linkKey, agentToken, created } = await fresh()
  expect(created).toBe(true)
  expect(await stub.accepts('link', linkKey!)).toBe(true)
  expect(await stub.accepts('agent', agentToken)).toBe(true)
  expect(await stub.accepts('agent', linkKey!)).toBe(false)
  const dump = await runInDurableObject(stub, (_i, state) =>
    JSON.stringify(state.storage.sql.exec('SELECT * FROM meta').toArray()))
  expect(dump).not.toContain(linkKey!); expect(dump).not.toContain(agentToken)
})

test('re-register with same address gives a fresh agent token and no link key', async () => {
  const { stub, linkKey, agentToken } = await fresh()
  const r = await registerOk(stub)
  expect(r.created).toBe(false)
  expect(r.linkKey).toBeUndefined()
  expect(r.agentToken).not.toBe(agentToken)
  expect(await stub.accepts('agent', agentToken)).toBe(false)
  expect(await stub.accepts('agent', r.agentToken)).toBe(true)
  expect(await stub.accepts('link', linkKey!)).toBe(true)
})

test('each register and boot records when the worker started', async () => {
  const before = Date.now()
  const { stub, agentToken } = await fresh()
  const registered = (await stub.status())!.startedAt!
  expect(registered).toBeGreaterThanOrEqual(before)
  await tick()
  expect(await stub.boot(agentToken, reg)).not.toBeNull()
  expect((await stub.status())!.startedAt).toBeGreaterThan(registered)
})

test('the model a reply names is the agent\'s until its worker starts again, and a page is told it with the harness', async () => {
  const { stub, agentToken, linkKey } = await fresh()
  const a = ok(await stub.enqueue('a', 'cli')), b = ok(await stub.enqueue('b', 'cli'))
  await take(stub, agentToken)
  await stub.reply(a.id, { ...finish, model: 'claude-opus-5-5' })
  await take(stub, agentToken)
  await stub.reply(b.id, finish)
  expect((await stub.status())!.model).toBe('claude-opus-5-5')
  const page = await (await viewer(stub, null, `/a/a-b/${linkKey}/feed`)).json<{ agent: unknown }>()
  expect(page.agent).toEqual({ harness: 'claude', model: 'claude-opus-5-5' })
  await stub.boot(agentToken, reg)
  expect(await stub.status()).not.toHaveProperty('model')
})

test('the folder a reply says the harness worked in is kept beside the agent\'s own until a reply names none or its worker starts again', async () => {
  const { stub, agentToken } = await fresh()
  const reply = async (workdir?: string) => {
    const m = ok(await stub.enqueue('a', 'cli'))
    await take(stub, agentToken)
    await stub.reply(m.id, { ...finish, ...(workdir && { workdir }) })
  }
  await reply('/repo/.claude/worktrees/ux')
  expect(await stub.status()).toMatchObject({ workdir: '/repo/.claude/worktrees/ux' })
  await reply()
  expect(await stub.status()).not.toHaveProperty('workdir')
  await reply('/repo/.claude/worktrees/ux')
  expect(await stub.status()).toMatchObject({ workdir: '/repo/.claude/worktrees/ux' })
  expect(await stub.status()).not.toHaveProperty('cwd')
  await stub.boot(agentToken, { ...reg, cwd: '/repo' })
  expect(await stub.status()).toMatchObject({ cwd: '/repo' })
  expect(await stub.status()).not.toHaveProperty('workdir')
})

test('addresses that map to the same id conflict and change nothing', async () => {
  const { stub, agentToken } = await fresh()
  expect(await stub.register({ ...reg, id: 'a-b', address: 'a-b@c', harness: 'codex' })).toEqual({ conflict: true })
  expect(await stub.status()).toMatchObject({ address: 'a@b', harness: 'claude' })
  const other = ns.get(ns.newUniqueId())
  await other.register({ ...reg, id: 'a-b-c', address: 'a-b@c' })
  expect(await other.register({ ...reg, id: 'a-b-c', address: 'a@b-c' })).toEqual({ conflict: true })
  expect(await other.status()).toMatchObject({ address: 'a-b@c' })
  expect(await stub.accepts('agent', agentToken)).toBe(true)
})

test('re-register fails the running message with "agent restarted" and does not re-queue it', async () => {
  const { stub, agentToken } = await fresh()
  const m = ok(await stub.enqueue('go', 'cli'))
  expect(await take(stub, agentToken)).toMatchObject({ id: m.id, status: 'running' })
  await registerOk(stub)
  expect(await stub.getMessage(m.id, 0)).toMatchObject({ status: 'failed', error: 'agent restarted' })
  expect((await stub.status())!.queued).toBe(0)
})

test('a running message is failed "not delivered" when its worker says ready again, and its waiter resolves', async () => {
  const { stub, agentToken } = await fresh()
  const m = ok(await stub.enqueue('lost', 'cli'))
  const taken = await take(stub, agentToken)
  expect(taken).toMatchObject({ id: m.id, status: 'running' })
  const waiting = stub.getMessage(m.id, 2000)
  await tick()
  ready(taken.socket)
  expect(await waiting).toMatchObject({ id: m.id, status: 'failed', error: 'not delivered' })
  expect((await stub.getMessage(m.id, 0))!.finishedAt).toBeTypeOf('number')
})

test('messages are handed out in arrival order', async () => {
  const { stub, agentToken } = await fresh()
  const a = ok(await stub.enqueue('a', 'cli')), b = ok(await stub.enqueue('b', 'cli'))
  expect(a.id).not.toBe(b.id)
  expect(await take(stub, agentToken)).toMatchObject({ id: a.id, status: 'running' })
  await stub.reply(a.id, finish)
  expect(await take(stub, agentToken)).toMatchObject({ id: b.id })
})

test('reply: exit 0 is done, anything else failed with default error, and refreshes lastSeen', async () => {
  const { stub, agentToken } = await fresh()
  const a = ok(await stub.enqueue('a', 'cli')), b = ok(await stub.enqueue('b', 'cli'))
  await take(stub, agentToken)
  expect(await stub.reply(a.id, { exitCode: 0, reply: 'ok', stderr: '' }))
    .toMatchObject({ status: 'done', reply: 'ok', exitCode: 0 })
  await take(stub, agentToken)
  expect(await stub.reply(b.id, { exitCode: 3, reply: '', stderr: 'x' }))
    .toMatchObject({ status: 'failed', error: 'exit 3', exitCode: 3 })
  expect((await stub.status())!.lastSeen).not.toBeNull()
  expect(await stub.reply('missing', finish)).toBeNull()
})

test('reply with an error is failed with that error', async () => {
  const { stub, agentToken } = await fresh()
  const m = ok(await stub.enqueue('a', 'cli')); await take(stub, agentToken)
  expect(await stub.reply(m.id, { exitCode: 0, reply: '', stderr: '', error: 'boom' }))
    .toMatchObject({ status: 'failed', error: 'boom' })
})

test('reply cuts stderr to its last 4096 chars and reply to its first 262144', async () => {
  const { stub, agentToken } = await fresh()
  const m = ok(await stub.enqueue('a', 'cli')); await take(stub, agentToken)
  const r = (await stub.reply(m.id, { exitCode: 0, reply: 'r'.repeat(300000), stderr: 'a'.repeat(5000) + 'END' }))!
  expect(r.reply).toHaveLength(262144)
  expect(r.stderr).toHaveLength(4096); expect(r.stderr!.endsWith('END')).toBe(true)
})

test('retried reply does not change a done message', async () => {
  const { stub, agentToken } = await fresh()
  const m = ok(await stub.enqueue('a', 'cli')); await take(stub, agentToken)
  const first = await stub.reply(m.id, finish)
  const again = await stub.reply(m.id, { exitCode: 1, reply: 'other', stderr: '', error: 'x' })
  expect(again).toEqual(first)
  expect(again).toMatchObject({ status: 'done', reply: 'r' })
})

test('getMessage(mid, 5000) resolves as soon as reply() lands', async () => {
  const { stub, agentToken } = await fresh()
  const m = ok(await stub.enqueue('a', 'cli')); await take(stub, agentToken)
  const t = Date.now()
  const waiting = stub.getMessage(m.id, 5000)
  await tick()
  await stub.reply(m.id, finish)
  expect(await waiting).toMatchObject({ status: 'done' })
  expect(Date.now() - t).toBeLessThan(2000)
  expect(await stub.getMessage('missing', 0)).toBeNull()
})

test('enqueue rejects text over 32768 bytes with 413', async () => {
  const { stub } = await fresh()
  expect(await stub.enqueue('x'.repeat(32768), 'cli')).toMatchObject({ ok: true })
  expect(await stub.enqueue('x'.repeat(32769), 'cli')).toMatchObject({ ok: false, status: 413 })
  expect(await stub.enqueue('é'.repeat(16385), 'cli')).toMatchObject({ ok: false, status: 413 })
})

test('enqueue rejects the 51st queued message with 429', async () => {
  const { stub } = await fresh()
  await runInDurableObject(stub, (_i, state) => {
    for (let n = 0; n < 50; n++) {
      state.storage.sql.exec(`INSERT INTO messages (id, text, status, created_at) VALUES (?, 'x', 'queued', ?)`, `m${n}`, Date.now())
    }
  })
  expect(await stub.enqueue('one more', 'cli')).toMatchObject({ ok: false, status: 429 })
  expect((await stub.status())!.queued).toBe(50)
})

test('enqueue rejects the 31st send inside 60 s with 429 and retryAfter > 0', async () => {
  const { stub } = await fresh()
  for (let n = 0; n < 30; n++) expect(await stub.enqueue('x', 'cli')).toMatchObject({ ok: true })
  const r = await stub.enqueue('x', 'cli')
  expect(r).toMatchObject({ ok: false, status: 429 })
  if (!r.ok) expect(r.retryAfter).toBeGreaterThan(0)
})

test('destroy clears everything; later calls see not registered', async () => {
  const { stub, linkKey, agentToken } = await fresh()
  ok(await stub.enqueue('a', 'cli'))
  await stub.destroy()
  expect(await stub.status()).toBeNull()
  expect(await stub.accepts('link', linkKey!)).toBe(false)
  expect(await stub.accepts('agent', agentToken)).toBe(false)
  expect(await stub.rotate()).toBeNull()
})

test('rotate replaces the link key', async () => {
  const { stub, linkKey } = await fresh()
  const r = (await stub.rotate())!
  expect(await stub.accepts('link', r.linkKey)).toBe(true)
  expect(await stub.accepts('link', linkKey!)).toBe(false)
})

test('alarm removes messages older than 7 days and keeps newer ones', async () => {
  const { stub } = await fresh()
  await runInDurableObject(stub, (_i, state) => {
    const ins = (id: string, age: number) => state.storage.sql.exec(
      `INSERT INTO messages (id, text, status, created_at) VALUES (?, 'x', 'done', ?)`, id, Date.now() - age)
    ins('old', 7 * 86400_000 + 1000); ins('new', 6 * 86400_000)
  })
  expect(await runDurableObjectAlarm(stub)).toBe(true)
  expect(await stub.getMessage('old', 0)).toBeNull()
  expect(await stub.getMessage('new', 0)).not.toBeNull()
  expect(await runDurableObjectAlarm(stub)).toBe(true)
})

test('a file is stored in parts under its message, and handed out with what the message says of it', async () => {
  const { stub } = await fresh()
  const bytes = new Uint8Array(2.5 * 1024 * 1024)
  bytes.set([1, 2, 3]); bytes.set([4, 5, 6], bytes.length - 3)
  await stub.putFile('m-1', 0, bytes.buffer)
  const m = ok(await stub.enqueue('', 'cli', { id: 'm-1', files: [{ name: 'a.bin', type: 'application/octet-stream', size: bytes.length }] }))
  expect(m).toMatchObject({ id: 'm-1', text: '', files: [{ name: 'a.bin', size: bytes.length }] })
  expect(await runInDurableObject(stub, (_i, state) => state.storage.sql.exec('SELECT COUNT(*) AS n FROM files').one().n)).toBe(3)
  const f = await stub.file('m-1', 0), got = new Uint8Array(await f.arrayBuffer())
  expect(f.headers.get('Content-Disposition')).toBe("attachment; filename*=UTF-8''a.bin")
  expect([got.length, ...got.subarray(0, 3), ...got.subarray(-3)]).toEqual([bytes.length, 1, 2, 3, 4, 5, 6])
  expect((await stub.file('m-1', 1)).status).toBe(404)
  expect((await stub.file('m-2', 0)).status).toBe(404)
})

test('the alarm removes files no message came for after an hour, and files whose message is gone', async () => {
  const { stub } = await fresh()
  for (const id of ['kept', 'fresh', 'orphan']) await stub.putFile(id, 0, new Uint8Array([1]).buffer)
  ok(await stub.enqueue('x', 'cli', { id: 'kept', files: [{ name: 'a', type: 'text/plain', size: 1 }] }))
  await runInDurableObject(stub, (_i, state) => {
    state.storage.sql.exec(`UPDATE files SET created_at = ? WHERE message_id != 'fresh'`, Date.now() - 3600_000 - 1000)
  })
  expect(await runDurableObjectAlarm(stub)).toBe(true)
  const left = await runInDurableObject(stub, (_i, state) => state.storage.sql.exec('SELECT message_id FROM files ORDER BY message_id').toArray())
  expect(left.map((r) => r.message_id)).toEqual(['fresh', 'kept'])
})

test('a refused send keeps none of its files', async () => {
  const { stub } = await fresh()
  await stub.putFile('m-1', 0, new Uint8Array([1]).buffer)
  const r = await stub.enqueue('x'.repeat(40_000), 'cli', { id: 'm-1', files: [{ name: 'a', type: 'application/octet-stream', size: 1 }] })
  expect(r).toMatchObject({ ok: false, status: 413 })
  expect(await runInDurableObject(stub, (_i, state) => state.storage.sql.exec('SELECT COUNT(*) AS n FROM files').one().n)).toBe(0)
})

test('putFile on a deleted agent stores nothing, and destroy removes the files', async () => {
  const { stub } = await fresh()
  await stub.putFile('m-1', 0, new Uint8Array([1]).buffer)
  await stub.destroy()
  await stub.putFile('m-2', 0, new Uint8Array([1]).buffer)
  expect(await runInDurableObject(stub, (_i, state) => state.storage.sql.exec('SELECT COUNT(*) AS n FROM files').one().n)).toBe(0)
})

test('re-register with the same address updates the harness', async () => {
  const { stub } = await fresh()
  await stub.register({ ...reg, harness: 'pi' })
  expect(await stub.status()).toMatchObject({ harness: 'pi' })
})

test('enqueue after destroy returns 404 and stores nothing', async () => {
  const { stub } = await fresh()
  await stub.destroy()
  expect(await stub.enqueue('x', 'cli')).toEqual({ ok: false, status: 404, error: 'not found' })
  const n = await runInDurableObject(stub, (_i, state) =>
    state.storage.sql.exec('SELECT COUNT(*) AS n FROM messages').one().n)
  expect(n).toBe(0)
})

test('register after destroy starts with zero messages', async () => {
  const { stub } = await fresh()
  await runInDurableObject(stub, (_i, state) => {
    state.storage.sql.exec('DELETE FROM meta')
    state.storage.sql.exec(`INSERT INTO messages (id, text, status, created_at) VALUES ('stale', 'x', 'queued', 1)`)
  })
  await registerOk(stub)
  expect((await stub.status())!.queued).toBe(0)
})

const bootAs = { harness: 'codex' } as const

test('boot with the current agent token issues a fresh one, updates the harness, and returns no link key', async () => {
  const { stub, agentToken, linkKey } = await fresh()
  const r = (await stub.boot(agentToken, bootAs))!
  expect(r).toEqual({ address: 'a@b', id: 'a-b', agentToken: expect.any(String) })
  expect(r.agentToken).not.toBe(agentToken)
  expect(await stub.accepts('agent', agentToken)).toBe(false)
  expect(await stub.accepts('agent', r.agentToken)).toBe(true)
  expect(await stub.accepts('link', linkKey!)).toBe(true)
  expect(await stub.status()).toMatchObject({ harness: 'codex' })
})

test('boot fails the running message with "agent restarted" and does not re-queue it', async () => {
  const { stub, agentToken } = await fresh()
  const m = ok(await stub.enqueue('go', 'cli'))
  await take(stub, agentToken)
  await stub.boot(agentToken, bootAs)
  expect(await stub.getMessage(m.id, 0)).toMatchObject({ status: 'failed', error: 'agent restarted' })
  expect((await stub.status())!.queued).toBe(0)
})

test('boot with a wrong or stale token, or on a deleted agent, returns null and changes nothing', async () => {
  const { stub, agentToken, linkKey } = await fresh()
  const r = (await stub.boot(agentToken, bootAs))!
  for (const t of [agentToken, linkKey!, 'nope', '']) expect(await stub.boot(t, { harness: 'pi' })).toBeNull()
  expect(await stub.accepts('agent', r.agentToken)).toBe(true)
  expect(await stub.status()).toMatchObject({ harness: 'codex' })
  await stub.destroy()
  expect(await stub.boot(r.agentToken, bootAs)).toBeNull()
  expect(await stub.status()).toBeNull()
})

test('an agent whose messages table predates progress gains the columns and keeps its messages', async () => {
  const { stub, agentToken } = await fresh()
  const old = ok(await stub.enqueue('from before', 'cli'))
  await runInDurableObject(stub, (_i, state) => {
    state.storage.sql.exec('ALTER TABLE messages DROP COLUMN progress')
    state.storage.sql.exec('ALTER TABLE messages DROP COLUMN progress_count')
    new Store(state.storage.sql, () => {})
    const columns = state.storage.sql.exec<{ name: string }>('PRAGMA table_info(messages)').toArray().map((c) => c.name)
    expect(columns).toEqual(expect.arrayContaining(['progress', 'progress_count']))
  })
  expect(await stub.getMessage(old.id, 0)).toMatchObject({ id: old.id, text: 'from before', status: 'queued' })
  const taken = await take(stub, agentToken)
  expect(taken).toMatchObject({ id: old.id, status: 'running' })
  progress(taken.socket, old.id, ['step'])
  await tick()
  expect(await stub.getMessage(old.id, 0)).toMatchObject({ progress: ['step'], progressCount: 1 })
})

test('an agent whose messages table predates the feed gains rev and its messages appear in the feed', async () => {
  const { stub } = await fresh()
  const old = ok(await stub.enqueue('from before', 'cli'))
  await runInDurableObject(stub, (_i, state) => {
    state.storage.sql.exec('ALTER TABLE messages DROP COLUMN rev')
    state.storage.sql.exec(`DELETE FROM meta WHERE key = 'rev'`)
    new Store(state.storage.sql, () => {})
    const columns = state.storage.sql.exec<{ name: string }>('PRAGMA table_info(messages)').toArray().map((c) => c.name)
    expect(columns).toContain('rev')
  })
  expect(await view(stub, null)).toMatchObject({ rev: 0, messages: [{ id: old.id, text: 'from before' }] })
  const next = ok(await stub.enqueue('after', 'cli'))
  expect(await view(stub, null)).toMatchObject({ rev: 1, messages: [{ id: old.id }, { id: next.id }] })
  const { rev } = await view(stub, null)
  expect(await view(stub, rev)).toMatchObject({ rev, messages: [] })
})

test('a watching chat is pushed each change, and destroy closes it as gone', async () => {
  const { stub } = await fresh()
  const w = await viewer(stub, null)
  expect(await w.json()).toMatchObject({ rev: 0, messages: [] })
  const m = ok(await stub.enqueue('hi', 'cli'))
  expect(await w.json()).toMatchObject({ rev: 1, messages: [{ id: m.id, status: 'queued' }], status: { queued: 1 } })
  await stub.destroy()
  expect((await w.closed).code).toBe(4004)
})

test('a copy carries the names of its files', async () => {
  const { stub } = await fresh()
  const files = [{ name: 'a.png', type: 'image/png', size: 3 }]
  const r = await stub.copy({ sourceId: 'src-1', text: '', createdAt: 1, origin: 'remote', files })
  if (!r.ok) throw new Error(r.error)
  expect(r.message.files).toEqual(files)
  expect((await stub.file(r.message.id, 0)).status).toBe(404)
})

test('register and boot store the working folder and the worker\'s addresses, and status returns them', async () => {
  const stub = ns.get(ns.newUniqueId())
  const r = await registerOk(stub, { ...reg, cwd: '/w/one', links: ['local', 'remote'] })
  expect(await stub.status()).toMatchObject({ cwd: '/w/one', links: ['local', 'remote'] })
  await stub.boot(r.agentToken, { harness: 'claude', cwd: '/w/two', links: ['remote'] })
  expect(await stub.status()).toMatchObject({ cwd: '/w/two', links: ['remote'] })
})

test('a worker without a folder has none in status', async () => {
  const { stub } = await fresh()
  const s = await stub.status()
  expect(s).not.toHaveProperty('cwd')
  expect(s).not.toHaveProperty('links')
})

test('an agent whose messages table predates files gains the column and keeps its messages', async () => {
  const { stub } = await fresh()
  const old = ok(await stub.enqueue('from before', 'cli'))
  await runInDurableObject(stub, (_i, state) => {
    state.storage.sql.exec('ALTER TABLE messages DROP COLUMN files')
    new Store(state.storage.sql, () => {})
    const columns = state.storage.sql.exec<{ name: string }>('PRAGMA table_info(messages)').toArray().map((c) => c.name)
    expect(columns).toContain('files')
  })
  expect(await stub.getMessage(old.id, 0)).toMatchObject({ id: old.id, text: 'from before' })
  expect(ok(await stub.enqueue('after', 'chat')).text).toBe('after')
})

test('a chat page frame gives the status and the messages after a revision', async () => {
  const { stub } = await fresh()
  const m = ok(await stub.enqueue('hi', 'chat'))
  const first = await view(stub, null)
  expect(first.status).toMatchObject({ address: 'a@b', queued: 1 })
  expect(first.messages).toMatchObject([{ id: m.id, text: 'hi' }])
  expect((await view(stub, first.rev)).messages).toEqual([])
})

test('a chat page socket to a removed worker is closed as gone', async () => {
  const { stub } = await fresh()
  await stub.destroy()
  expect((await (await viewer(stub, null)).closed).code).toBe(4004)
})
