import { env, exports } from 'cloudflare:workers'
import { runInDurableObject } from 'cloudflare:test'
import { expect, test, vi } from 'vitest'
import { chatBuild } from '../src/pages/chat'
import { sha256Hex } from '../src/secrets'
import { asks, bash, connect, ready, settle, take, upgrade, watch } from './frames'

const worker = (exports as unknown as { default: Fetcher }).default
const OWNER = 'owner-secret'
const base = 'https://server.test'
let seq = 0
const uniq = () => `d${Date.now().toString(36)}${seq++}`

// A signed-in browser's cookie, sent from the chat's own origin unless another is given.
const headers = (session: string, origin = base) => ({ Cookie: session, Origin: origin })
const socketTo = (path: string, session: string, origin?: string) =>
  worker.fetch(new Request(base + path, { headers: { ...upgrade.headers, ...headers(session, origin) } }))

function call(method: string, path: string, o: { token?: string; body?: unknown; session?: string; origin?: string } = {}) {
  const h: Record<string, string> = o.session === undefined ? {} : headers(o.session, o.origin)
  if (o.token !== undefined) h.Authorization = `Bearer ${o.token}`
  const body = method === 'GET' || o.body === undefined ? undefined : JSON.stringify(o.body)
  return worker.fetch(new Request(base + path, { method, headers: h, body, redirect: 'manual' }))
}

async function register(name = uniq(), more: object = {}) {
  const res = await call('POST', '/agents', { token: OWNER, body: { name, machine: 'box', harness: 'claude', ...more } })
  expect(res.status).toBe(200)
  return await res.json() as { address: string; id: string; agentToken: string; url?: string }
}

async function issue(): Promise<string> {
  const res = await call('POST', '/signin', { token: OWNER })
  expect(res.status).toBe(200)
  return new URL((await res.json() as { url: string }).url).pathname
}

async function signIn(): Promise<string> {
  const res = await call('GET', await issue())
  return res.headers.get('Set-Cookie')!.split(';')[0]
}

const isChat = async (res: Response) => (await res.text()).includes(`<body data-build="${chatBuild()}">`)

test('POST /signin issues a one-time sign-in link for the owner only', async () => {
  const res = await call('POST', '/signin', { token: OWNER })
  expect(res.status).toBe(200)
  expect((await res.json() as { url: string }).url).toMatch(/^https:\/\/server\.test\/signin\/[A-Za-z0-9_-]{43}$/)
  expect((await call('POST', '/signin')).status).toBe(401)
  expect((await call('POST', '/signin', { token: 'wrong' })).status).toBe(401)
})

test('a sign-in link sets the session cookie once; / then serves the chat with the page headers', async () => {
  const path = await issue()
  const first = await call('GET', path)
  expect(first.status).toBe(303)
  expect(first.headers.get('Location')).toBe('/')
  expect(first.headers.get('Set-Cookie')).toMatch(/^volo=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/)
  const session = first.headers.get('Set-Cookie')!.split(';')[0]
  const res = await call('GET', '/', { session })
  expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
  expect(res.headers.get('Content-Security-Policy'))
    .toBe("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'")
  expect(res.headers.get('Cache-Control')).toBe('no-store, no-transform')
  expect(await isChat(res)).toBe(true)
  const again = await call('GET', path)
  expect(again.status).toBe(303)
  expect(again.headers.get('Set-Cookie')).toBeNull()
})

test('without a session, / says how to sign in', async () => {
  for (const session of [undefined, 'volo=wrong']) {
    const res = await call('GET', '/', { session })
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('<code>volo chat</code>')
    expect(html).not.toContain('data-build')
  }
})

test('a sign-in link expires after 5 minutes', async () => {
  const path = await issue()
  const ns = (env as unknown as { DIRECTORY: DurableObjectNamespace }).DIRECTORY
  const key = `signin:${await sha256Hex(path.split('/')[2])}`
  await runInDurableObject(ns.get(ns.idFromName('directory')), (_i, state) => {
    expect(state.storage.kv.get<number>(key)).toBeGreaterThan(Date.now() + 4 * 60_000)
    state.storage.kv.put(key, Date.now() - 1)
  })
  expect((await call('GET', path)).headers.get('Set-Cookie')).toBeNull()
})

test('issuing another link ends no session, and a session is not an owner token', async () => {
  const session = await signIn()
  await issue()
  expect(await isChat(await call('GET', '/', { session }))).toBe(true)
  const secret = session.split('=')[1]
  expect((await call('GET', '/agents', { token: secret })).status).toBe(401)
  expect((await call('POST', '/signin', { token: secret })).status).toBe(401)
})

test('signing out ends the session, clears the cookie and closes its chat pages; others stay', async () => {
  const session = await signIn(), other = await signIn()
  const open = await directorySocket(session), stays = await directorySocket(other)
  await open.next(); await stays.next()
  const res = await call('POST', '/d/signout', { session })
  expect(res.status).toBe(204)
  expect(res.headers.get('Set-Cookie')).toMatch(/^volo=; Path=\/; Max-Age=0;/)
  expect((await open.closed).code).toBe(4004)
  expect(await isChat(await call('GET', '/', { session }))).toBe(false)
  expect((await call('GET', '/d/feed', { session })).status).toBe(401)
  await settle()
  expect(stays.ws.readyState).toBe(WebSocket.OPEN)
})

test('what acts on a session must come from its own origin', async () => {
  const session = await signIn()
  const a = await register()
  for (const origin of ['', 'https://evil.test']) {
    expect((await call('POST', `/d/workers/${a.id}/messages`, { body: { text: 'x' }, session, origin })).status).toBe(403)
    expect((await socketTo(`/d/feed?build=${chatBuild()}`, session, origin)).status).toBe(403)
  }
  expect((await call('GET', '/d/feed', { session, origin: '' })).status).toBe(204)
})

type Frame = {
  ids: string[]; rev: number; status: { id: string; address: string; online: boolean; queued: number }
  messages: Array<{ id: string; text: string; stderr?: string }>
}
const directorySocket = (session: string) => watch(`/d/feed?build=${chatBuild()}`, headers(session))
const workerSocket = (session: string, id: string, since = '') => watch(`/d/workers/${id}/feed?since=${since}`, headers(session))
// What a chat loads: the agents' ids, then each one's first frame.
async function load(session: string) {
  const directory = await directorySocket(session)
  const { ids } = await directory.json<Frame>()
  directory.ws.close()
  const workers = await Promise.all(ids.map(async (id) => {
    const w = await workerSocket(session, id)
    const first = await w.json<Frame>()
    w.ws.close()
    return [id, first] as const
  }))
  return { ids, workers: Object.fromEntries(workers) }
}
const ownerSend = (id: string, text: string) => call('POST', `/agents/${id}/messages`, { token: OWNER, body: { text } })
async function clearWorkers() {
  const all = await (await call('GET', '/agents', { token: OWNER })).json() as Array<{ id: string }>
  for (const w of all) await call('DELETE', `/agents/${w.id}`, { token: OWNER })
}

test('a first load lists every worker with its status and messages, without stderr', async () => {
  const session = await signIn()
  const a = await register(), b = await register()
  await ownerSend(a.id, 'hello a')
  const m = await take(a.id, a.agentToken)
  await call('POST', `/agents/${a.id}/messages/${m.id}/reply`, { token: a.agentToken, body: { exitCode: 1, reply: 'r', stderr: 'secret-stderr' } })
  const { ids, workers } = await load(session)
  expect(ids).toEqual(expect.arrayContaining([a.id, b.id]))
  expect(workers[a.id].status).toMatchObject({ id: a.id, address: a.address })
  expect(workers[a.id].messages).toMatchObject([{ text: 'hello a' }])
  expect(workers[a.id].messages[0]).not.toHaveProperty('stderr')
})

test('each worker\'s socket is pushed its own changes and status, and its worker connecting', async () => {
  const session = await signIn()
  const a = await register(), b = await register()
  const wa = await workerSocket(session, a.id), wb = await workerSocket(session, b.id)
  await wa.next(); await wb.next()
  await ownerSend(b.id, 'wake up')
  expect(await wb.json()).toMatchObject({ messages: [{ text: 'wake up' }], status: { queued: 1 } })
  await settle()
  expect(wa.frames).toEqual([])
  await connect(a.id, a.agentToken)
  expect(await wa.json()).toMatchObject({ messages: [], status: { online: true } })
})

test('the directory pushes the ids as workers come and go; a removed worker\'s socket closes as gone', async () => {
  const session = await signIn()
  const a = await register()
  const directory = await directorySocket(session)
  expect((await directory.json<Frame>()).ids).toContain(a.id)
  const c = await register()
  expect((await directory.json<Frame>()).ids).toEqual(expect.arrayContaining([a.id, c.id]))
  const wa = await workerSocket(session, a.id)
  await wa.next()
  await call('DELETE', `/agents/${a.id}`, { token: OWNER })
  expect((await directory.json<Frame>()).ids).not.toContain(a.id)
  expect((await wa.closed).code).toBe(4004)
  expect((await (await workerSocket(session, a.id)).closed).code).toBe(4004)
})

test('a garbage since is a first load', async () => {
  const session = await signIn()
  const a = await register()
  await ownerSend(a.id, 'still here')
  for (const since of ['%%%', '-x', 'eyJ4Ijoi'])
    expect((await (await workerSocket(session, a.id, since)).json<Frame>()).messages).toMatchObject([{ text: 'still here' }])
})

test('a chat page of another build is closed with the reload code; the HTTP feed names the build', async () => {
  const session = await signIn()
  expect(await (await watch('/d/feed?build=stale', headers(session))).closed).toEqual({ code: 4002, reason: chatBuild() })
  const res = await call('GET', '/d/feed', { session })
  expect(res.status).toBe(204)
  expect(res.headers.get('X-Volo-Build')).toBe(chatBuild())
})

test('the owner token uses the chat API from an app: no session, origin or build', async () => {
  await clearWorkers()
  const a = await register()
  const app = { Authorization: `Bearer ${OWNER}` }
  const directory = await watch('/d/feed', app)
  expect((await directory.json<Frame>()).ids).toEqual([a.id])
  const sent = await call('POST', `/d/workers/${a.id}/messages`, { token: OWNER, body: { text: 'from the app' } })
  expect(sent.status).toBe(202)
  expect((await (await watch(`/d/workers/${a.id}/feed`, app)).json<Frame>()).messages).toMatchObject([{ text: 'from the app' }])
  expect((await call('POST', '/d/signout', { token: OWNER })).status).toBe(404)
})

test('the owner answers a prompt from the chat or the app, and its worker is handed the verdict; then it is no longer open', async () => {
  const session = await signIn()
  const a = await register(uniq(), { live: true })
  const s = await connect(a.id, a.agentToken)
  const decide = (id: string, body: unknown, o: { session?: string; token?: string } = { session }) =>
    call('POST', `/d/workers/${a.id}/asks/${id}`, { body, ...o })
  const chat = await workerSocket(session, a.id)
  await chat.next()
  asks(s, bash('abcde', 'fghij'))
  expect((await chat.json<{ status: object }>()).status).toMatchObject({ asks: [{ id: 'abcde', tool: 'Bash', text: 'touch x' }, { id: 'fghij' }] })
  expect((await decide('abcde', { allow: 'yes' })).status).toBe(400)
  expect((await decide('nopes', { allow: true })).status).toBe(409)
  expect((await decide('abcde', { allow: false })).status).toBe(204)
  expect(await s.json()).toEqual({ type: 'verdict', id: 'abcde', allow: false })
  expect((await decide('abcde', { allow: true })).status).toBe(409)
  expect((await chat.json<{ status: object }>()).status).toMatchObject({ asks: [{ id: 'fghij' }] })
  expect((await decide('fghij', { allow: true }, { token: a.agentToken })).status).toBe(401)
  expect((await call('POST', `${new URL(a.url!).pathname}/asks/fghij`, { body: { allow: true } })).status).toBe(404)
  expect((await decide('fghij', { allow: true }, { token: OWNER })).status).toBe(204)
  expect(await s.json()).toEqual({ type: 'verdict', id: 'fghij', allow: true })
  expect((await load(session)).workers[a.id].status).not.toHaveProperty('asks')
  asks(s, bash('klmno'))
  await settle()
  s.ws.close()
  await settle()
  expect((await load(session)).workers[a.id].status).not.toHaveProperty('asks')
  expect((await decide('klmno', { allow: true })).status).toBe(409)
})

test('a server without Apple\'s key enlists no device', async () => {
  expect((await call('PUT', `/d/devices/${'ab'.repeat(32)}`, { token: OWNER, body: {} })).status).toBe(404)
})

test('a wrong token, or a session sent as one, is refused', async () => {
  const a = await register()
  for (const token of ['wrong', (await signIn()).slice('volo='.length)]) {
    expect((await (await watch('/d/feed', { Authorization: `Bearer ${token}` })).closed).code).toBe(4004)
    expect((await call('GET', '/d/feed', { token })).status).toBe(401)
    expect((await call('POST', `/d/workers/${a.id}/messages`, { token, body: { text: 'x' } })).status).toBe(401)
  }
})

test('without a session the feeds are gone and the rest is 401', async () => {
  const a = await register()
  for (const session of ['volo=wrong', '']) {
    expect((await (await watch(`/d/feed?build=${chatBuild()}`, headers(session))).closed).code).toBe(4004)
    expect((await socketTo(`/d/workers/${a.id}/feed`, session)).status).toBe(401)
    expect((await call('POST', `/d/workers/${a.id}/messages`, { body: { text: 'x' }, session })).status).toBe(401)
  }
})

test('an open chat sees a worker go offline when its socket closes', async () => {
  const session = await signIn()
  const a = await register()
  const chat = await workerSocket(session, a.id)
  expect((await chat.json<Frame>()).status.online).toBe(false)
  const w = await connect(a.id, a.agentToken)
  expect((await chat.json<Frame>()).status.online).toBe(true)
  w.ws.close(1000)
  expect((await chat.json<Frame>()).status.online).toBe(false)
})

test('a send to one agent returns 202; an unknown agent is 404, and there is no send to several', async () => {
  const session = await signIn()
  const a = await register()
  const res = await call('POST', `/d/workers/${a.id}/messages`, { body: { text: 'just you' }, session })
  expect(res.status).toBe(202)
  expect(await res.json()).toMatchObject({ text: 'just you', status: 'queued' })
  expect((await call('POST', `/d/workers/nobody-here/messages`, { body: { text: 'x' }, session })).status).toBe(404)
  expect((await call('POST', `/d/workers/${a.id}/messages`, { body: {}, session })).status).toBe(400)
  expect((await call('POST', '/d/messages', { body: { text: 'x', to: 'all' }, session })).status).toBe(404)
})

test('a file sent with a message is kept under it, which the chat fetches; another agent and no session cannot', async () => {
  const session = await signIn()
  const a = await register(), b = await register()
  const body = new FormData()
  body.append('file', new File(['hi'], 'note.txt', { type: 'text/plain' }))
  const res = await worker.fetch(new Request(`${base}/d/workers/${b.id}/messages`, { method: 'POST', body, headers: headers(session) }))
  const m = await res.json() as { id: string; text: string; files: unknown }
  expect(m).toMatchObject({ text: '', files: [{ name: 'note.txt', type: 'text/plain', size: 2 }] })
  const path = `/d/workers/${b.id}/messages/${m.id}/files/0`
  expect(await (await call('GET', path, { session })).text()).toBe('hi')
  expect((await call('GET', `/d/workers/${a.id}/messages/${m.id}/files/0`, { session })).status).toBe(404)
  expect((await call('GET', path)).status).toBe(401)
})

test('a worker whose messages predate revisions sends them first, then only what changes', async () => {
  const session = await signIn()
  const a = await register()
  await ownerSend(a.id, 'from before')
  const ns = (env as unknown as { AGENT: DurableObjectNamespace }).AGENT
  await runInDurableObject(ns.get(ns.idFromName(a.id)), (_i, state) => {
    state.storage.sql.exec('UPDATE messages SET rev = 0')
    state.storage.sql.exec(`DELETE FROM meta WHERE key = 'rev'`)
  })
  const w = await workerSocket(session, a.id)
  expect(await w.json()).toMatchObject({ rev: 0, messages: [{ text: 'from before' }] })
  await ownerSend(a.id, 'after')
  expect(await w.json()).toMatchObject({ messages: [{ text: 'after' }] })
})

test('a worker that cannot be read refuses its socket with a logged 500; the others still load', async () => {
  const session = await signIn()
  const a = await register(), broken = await register()
  const ns = (env as unknown as { AGENT: DurableObjectNamespace }).AGENT
  await runInDurableObject(ns.get(ns.idFromName(broken.id)), (_i, state) => { state.storage.sql.exec('DROP TABLE messages') })
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    expect((await socketTo(`/d/workers/${broken.id}/feed`, session)).status).toBe(500)
    expect(logged.mock.calls.flat().join(' ')).toMatch(/no such table: messages/)
    expect((await (await workerSocket(session, a.id)).json<Frame>()).status).toMatchObject({ id: a.id })
  } finally {
    logged.mockRestore()
    await call('DELETE', `/agents/${broken.id}`, { token: OWNER })
  }
})

test('an unexpected error answers 500 and logs only its name and message', async () => {
  const broken = await register()
  const ns = (env as unknown as { AGENT: DurableObjectNamespace }).AGENT
  await runInDurableObject(ns.get(ns.idFromName(broken.id)), (_i, state) => { state.storage.sql.exec('DROP TABLE messages') })
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const res = await call('GET', '/agents', { token: OWNER })
    expect(res.status).toBe(500)
    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0]).toEqual([expect.stringMatching(/^Error: .*no such table: messages/)])
    expect(logged.mock.calls[0][0]).not.toContain(OWNER)
  } finally {
    logged.mockRestore()
    await call('DELETE', `/agents/${broken.id}`, { token: OWNER })
  }
})

test('a single-owner chat is sent no plan', async () => {
  const feed = await watch(`/d/feed?build=${chatBuild()}`, headers(await signIn()))
  expect((await feed.json<{ usage: unknown }>()).usage).toBeNull()
})

test('the single-owner sign-in page points at "volo chat", not GitHub', async () => {
  const page = await (await call('GET', '/')).text()
  expect(page).toContain('volo chat')
  expect(page).not.toContain('/auth/github')
  expect(page).not.toContain('volo-feedback')
})

test('the chat is told the rooms, watches one live, and writes to it as the captain', async () => {
  const session = await signIn()
  const name = `room${uniq()}`
  const made = await call('POST', '/agents', { token: OWNER, body: { name: uniq(), machine: 'box', harness: 'claude', rooms: true } })
  const a = await made.json() as { id: string; address: string; agentToken: string }
  const directory = await directorySocket(session)
  expect((await directory.json<{ rooms: string[] }>()).rooms).not.toContain(name)
  expect((await call('PUT', `/rooms/${name}`, { token: OWNER, body: { add: [a.id] } })).status).toBe(200)
  expect((await directory.json<{ rooms: string[] }>()).rooms).toContain(name)

  type RoomFrame = { state: { quiet: boolean; agents: { address: string; working?: number }[] }; posts: { from: string; text: string }[] }
  const roomSocket = (room: string) => watch(`/d/rooms/${room}/feed`, headers(session))
  const feed = await roomSocket(name)
  expect(await feed.json<RoomFrame>()).toMatchObject({ state: { quiet: true, agents: [{ address: a.address }] }, posts: [] })

  const worker = await connect(a.id, a.agentToken)
  ready(worker)
  await settle()
  expect((await call('POST', `/d/rooms/${name}/posts`, { session, body: { text: 'go' } })).status).toBe(200)
  const m = (await worker.json<{ message: { id: string } }>()).message
  const seen: RoomFrame[] = []
  const until = async (met: (f: RoomFrame) => boolean) => {
    for (;;) { const f = await feed.json<RoomFrame>(); seen.push(f); if (met(f)) return f }
  }
  await until((f) => !!f.state.agents[0].working)
  expect(seen.flatMap((f) => f.posts)).toMatchObject([{ from: 'captain', text: 'go' }])
  await call('POST', `/agents/${a.id}/messages/${m.id}/reply`, { token: a.agentToken, body: { exitCode: 0, reply: 'on it', stderr: '' } })
  expect(await until((f) => f.posts.length > 0)).toMatchObject({ state: { quiet: true }, posts: [{ from: a.address, text: 'on it' }] })

  expect((await call('POST', `/d/rooms/${name}/posts`, { session, origin: 'https://evil.test', body: { text: 'x' } })).status).toBe(403)
  expect((await call('POST', `/d/rooms/${name}/posts`, { session: 'volo=nobody', body: { text: 'x' } })).status).toBe(401)
  expect((await call('POST', '/d/rooms/nosuchroom/posts', { session, body: { text: 'x' } })).status).toBe(404)
  expect((await (await roomSocket('nosuchroom')).closed).code).toBe(4004)
  expect((await call('DELETE', `/rooms/${name}`, { token: OWNER })).status).toBe(204)
  expect((await feed.closed).code).toBe(4004)
  expect((await directory.json<{ rooms: string[] }>()).rooms).not.toContain(name)
})

test('the chat makes an empty room, moves an agent in and out, pauses it and deletes it', async () => {
  const session = await signIn()
  const name = `room${uniq()}`, other = `room${uniq()}`
  const made = await call('POST', '/agents', { token: OWNER, body: { name: uniq(), machine: 'box', harness: 'claude', rooms: true } })
  const a = await made.json() as { id: string; address: string }
  const directory = await directorySocket(session)
  await directory.json()
  const put = (room: string, body: unknown, as: { session?: string; origin?: string } = { session }) => call('PUT', `/d/rooms/${room}`, { ...as, body })
  type State = { agents: { id: string }[]; paused?: string }

  const empty = await put(name, { add: [] })
  expect(empty.status).toBe(200)
  expect(await empty.json<State>()).toMatchObject({ agents: [] })
  expect((await directory.json<{ rooms: string[] }>()).rooms).toContain(name)

  expect(await (await put(name, { add: [a.id] })).json<State>()).toMatchObject({ agents: [{ id: a.id }] })
  expect(await (await put(other, { add: [a.id] })).json<State>()).toMatchObject({ agents: [{ id: a.id }] })
  const rooms = await (await call('GET', '/rooms', { token: OWNER })).json<(State & { name: string })[]>()
  expect(rooms.find((r) => r.name === name)?.agents).toEqual([])
  expect(await (await put(other, { remove: [a.id] })).json<State>()).toMatchObject({ agents: [] })

  expect((await (await put(name, { paused: true })).json<State>()).paused).toBe('captain')
  expect((await (await put(name, { paused: false })).json<State>()).paused).toBeUndefined()

  expect((await put(name, { remove: [] })).status).toBe(400)
  expect((await put('nosuchroom', { paused: true })).status).toBe(404)
  expect((await put(name, { add: [] }, { session, origin: 'https://evil.test' })).status).toBe(403)
  expect((await put(name, { add: [] }, { session: 'volo=nobody' })).status).toBe(401)
  expect((await call('DELETE', `/d/rooms/${name}`, { session: 'volo=nobody' })).status).toBe(401)
  expect((await call('DELETE', `/d/rooms/${name}`, { session })).status).toBe(204)
  expect((await call('DELETE', `/d/rooms/${name}`, { session })).status).toBe(404)
  expect((await call('DELETE', `/d/rooms/${other}`, { session })).status).toBe(204)
})
