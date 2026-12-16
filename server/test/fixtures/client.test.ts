import { expect, test } from 'vitest'
import { base, call, connect, handed, progress, register, watch, worker } from '../frames'

// What the server sends a client, kept in protocol/fixtures for clients in other languages: the app's tests decode
// every file there. A change here changes what they read: update the files with "vitest -u", and the clients.
const OWNER = 'owner-secret', app = { Authorization: `Bearer ${OWNER}` }
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const steady = (v: unknown) => JSON.stringify(v, (_, x) => typeof x === 'number' && x > 1e11 ? 1767225600000 : typeof x === 'string' ? x.replace(UUID, 'id') : x, 2) + '\n'
const fixture = (name: string, v: unknown) => expect(steady(v)).toMatchFileSnapshot(`../../../protocol/fixtures/${name}.json`)
const reply = (id: string, token: string, mid: string, body: object) => call('POST', `/agents/${id}/messages/${mid}/reply`, { token, body })

test('the frames and answers a client reads', async () => {
  const a = (await register(OWNER, 'fixture', { cwd: '/code/api', links: ['local', 'remote'] })).body
  await fixture('agents', await (await watch('/d/feed', app)).json())

  const form = new FormData()
  form.set('text', 'read this')
  form.append('file', new File(['# notes'], 'notes.md'))
  await worker.fetch(new Request(`${base}/d/workers/${a.id}/messages`, { method: 'POST', body: form, headers: app }))
  const sent = await call('POST', `/d/workers/${a.id}/messages`, { token: OWNER, body: { text: 'second' } })
  await fixture('message', await sent.json())

  const socket = await connect(a.id, a.agentToken), first = await handed(socket)
  progress(socket, first.id, ['→ Read notes.md', 'thinking'])
  const feed = await watch(`/d/workers/${a.id}/feed`, app)
  let running = await feed.json<{ messages: { progress?: string[] }[] }>()
  while (!running.messages[0].progress) running = await feed.json()
  await fixture('feed-running', running)

  await reply(a.id, a.agentToken, first.id, { exitCode: 0, reply: 'Done.', stderr: '', model: 'opus', workdir: '/code/api/.worktrees/x' })
  const second = await handed(socket)
  await reply(a.id, a.agentToken, second.id, { exitCode: 1, reply: '', stderr: 'boom', error: 'exit 1' })
  await fixture('feed-settled', await (await watch(`/d/workers/${a.id}/feed`, app)).json())

  await fixture('error', await (await call('POST', `/d/workers/${a.id}/messages`, { token: OWNER, body: {} })).json())

  const mate = (await register(OWNER, 'mate', { rooms: true })).body
  await call('PUT', '/d/rooms/web', { token: OWNER, body: { add: [mate.id] } })
  await fixture('post', await (await call('POST', '/d/rooms/web/posts', { token: OWNER, body: { text: 'who takes the header?' } })).json())
  await fixture('room', await (await watch('/d/rooms/web/feed', app)).json())
  await fixture('agents-rooms', await (await watch('/d/feed', app)).json())
}, 20_000)
