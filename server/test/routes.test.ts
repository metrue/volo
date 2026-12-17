import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'
import { isOwner } from '../src/http/owner'
import { PAGE_BUILD } from '../src/pages/agent'
import { connect, frames, progress, ready, settle, take, upgrade, watch } from './frames'

const worker = (exports as unknown as { default: Fetcher }).default
const OWNER = 'owner-secret'
const base = 'https://server.test'
let seq = 0
const uniq = () => `t${Date.now().toString(36)}${seq++}`

function call(method: string, path: string, o: { token?: string; body?: unknown; raw?: string } = {}) {
  const headers: Record<string, string> = {}
  if (o.token !== undefined) headers.Authorization = `Bearer ${o.token}`
  const body = method === 'GET' ? undefined : (o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body)))
  return worker.fetch(new Request(base + path, { method, headers, body }))
}
const agentBody = (name: string) => ({ name, machine: 'box', harness: 'claude' })

async function register(name = uniq()) {
  const res = await call('POST', '/agents', { token: OWNER, body: agentBody(name) })
  expect(res.status).toBe(200)
  const j = await res.json() as { address: string; id: string; agentToken: string; url?: string }
  const key = j.url ? new URL(j.url).pathname.split('/')[3] : undefined
  return { ...j, key, name }
}
type Agent = Awaited<ReturnType<typeof register>>
const takeNext = (a: Agent) => take(a.id, a.agentToken)
const replyTo = (a: Agent, mid: string, body: object) =>
  call('POST', `/agents/${a.id}/messages/${mid}/reply`, { token: a.agentToken, body })
const NOT_FOUND = '{"error":"not found"}'

test('POST /agents creates and returns address, id, agentToken, url', async () => {
  const r = await register('alice')
  expect(r.address).toBe('alice@box'); expect(r.id).toBe('alice-box')
  expect(r.agentToken).toBeTruthy()
  expect(r.url).toMatch(new RegExp(`^${base}/a/alice-box/[A-Za-z0-9_-]{43}$`))
})

test('POST /agents rejects invalid input with 400 and id conflict with 409', async () => {
  for (const b of [{ ...agentBody('x'), name: 'Bad Name' }, { ...agentBody('x'), harness: 'vim' },
    { ...agentBody('x'), name: 5 }, { ...agentBody('x'), machine: undefined }])
    expect((await call('POST', '/agents', { token: OWNER, body: b })).status).toBe(400)
  expect((await call('POST', '/agents', { token: OWNER, raw: 'nope' })).status).toBe(400)
  await register('ab-c')
  const clash = await call('POST', '/agents', { token: OWNER, body: { name: 'ab', machine: 'c-box', harness: 'claude' } })
  expect(clash.status).toBe(409)
})

test('re-registering an address returns a new agentToken and no url', async () => {
  const a = await register()
  const res = await call('POST', '/agents', { token: OWNER, body: agentBody(a.name) })
  const b = await res.json() as { agentToken: string; url?: string }
  expect(res.status).toBe(200); expect(b.url).toBeUndefined(); expect(b.agentToken).not.toBe(a.agentToken)
})

test('GET /agents lists statuses; deleted agent disappears and its URL is 404', async () => {
  const a = await register()
  const list = await (await call('GET', '/agents', { token: OWNER })).json() as Array<{ id: string }>
  expect(list.map((s) => s.id)).toContain(a.id)
  expect((await call('DELETE', `/agents/${a.id}`, { token: OWNER })).status).toBe(204)
  const after = await (await call('GET', '/agents', { token: OWNER })).json() as Array<{ id: string }>
  expect(after.map((s) => s.id)).not.toContain(a.id)
  const res = await call('GET', `/a/${a.id}/${a.key}`)
  expect(res.status).toBe(404); expect(await res.text()).toBe(NOT_FOUND)
})

test('every answer names the server version, a 401 too; a server run from source is "dev"', async () => {
  for (const token of [OWNER, 'wrong']) {
    expect((await call('GET', '/agents', { token })).headers.get('X-Volo-Version')).toBe('dev')
  }
})

test('rotate returns a new url and the old key stops working', async () => {
  const a = await register()
  const res = await call('POST', `/agents/${a.id}/rotate`, { token: OWNER })
  expect(res.status).toBe(200)
  const { url } = await res.json() as { url: string }
  expect(url).toMatch(new RegExp(`^${base}/a/${a.id}/`)); expect(url).not.toBe(a.url)
  expect((await call('GET', new URL(url).pathname)).status).toBe(200)
  expect((await call('GET', `/a/${a.id}/${a.key}`)).status).toBe(404)
})

test('GET /a/:id/:key serves a placeholder page for a valid key', async () => {
  const a = await register()
  const res = await call('GET', `/a/${a.id}/${a.key}`)
  expect(res.status).toBe(200); expect(res.headers.get('content-type')).toContain('text/html')
})

test('owner send returns 202 with statusUrl; owner GET message includes stderr', async () => {
  const a = await register()
  const sent = await call('POST', `/agents/${a.id}/messages`, { token: OWNER, body: { text: 'hi' } })
  expect(sent.status).toBe(202)
  const m = await sent.json() as { id: string; status: string; statusUrl: string }
  expect(m.status).toBe('queued'); expect(m.statusUrl).toBe(`${base}/agents/${a.id}/messages/${m.id}`)
  const got = await call('GET', `/agents/${a.id}/messages/${m.id}`, { token: OWNER })
  expect(got.status).toBe(200); expect(await got.json()).toMatchObject({ id: m.id, text: 'hi' })
})

test('registering the agent again closes its worker\'s socket as replaced', async () => {
  const a = await register()
  await call('POST', `/agents/${a.id}/messages`, { token: OWNER, body: { text: 'go' } })
  const w = await takeNext(a)
  expect(w).toMatchObject({ text: 'go', status: 'running' })
  await call('POST', '/agents', { token: OWNER, body: agentBody(a.name) })
  expect((await w.socket.closed).code).toBe(4001)
})

test('link send and link get work with the key in the path or in a header, whose URLs never carry it', async () => {
  const a = await register()
  const forms: [string, string | undefined][] = [[`/a/${a.id}/${a.key}`, undefined], [`/a/${a.id}`, a.key]]
  for (const [path, token] of forms) {
    const sent = await call('POST', path, { token, body: { text: 'yo' } })
    expect(sent.status).toBe(202)
    const m = await sent.json() as { id: string; statusUrl: string }
    expect(m.statusUrl).toBe(`${base}${path}/messages/${m.id}`)
    expect((await call('GET', `${path}/messages/${m.id}`, { token })).status).toBe(200)
  }
})

test('in a header, a wrong key, another credential, none, or a key also in the path is the same 404', async () => {
  const a = await register()
  const sends = [...['wrongkey', a.agentToken, OWNER, undefined].map((token) => call('POST', `/a/${a.id}`, { token, body: { text: 'x' } })),
    call('POST', `/a/${a.id}/${a.key}`, { token: a.key, body: { text: 'x' } })]
  for (const res of await Promise.all(sends)) {
    expect(res.status).toBe(404); expect(await res.text()).toBe(NOT_FOUND)
  }
})

test('unknown agent, wrong key and rotated-out key return byte-identical 404s', async () => {
  const a = await register()
  const old = a.key
  await call('POST', `/agents/${a.id}/rotate`, { token: OWNER })
  const paths = [`/a/nope-box/${old}`, `/a/${a.id}/wrongkey`, `/a/${a.id}/${old}`,
    `/a/${a.id}/${old}/messages/abc`, `/nothing/here`]
  const responses = [...await Promise.all(paths.map((p) => call('GET', p))),
    await call('POST', `/a/${a.id}/${old}`, { body: { text: 'x' } })]
  for (const res of responses) {
    expect(res.status).toBe(404)
    expect(res.headers.get('content-type')).toBe(responses[0].headers.get('content-type'))
    expect(await res.text()).toBe(NOT_FOUND)
  }
})

test('rotated-out key cannot read a message it sent before rotation', async () => {
  const a = await register()
  const m = await (await call('POST', `/a/${a.id}/${a.key}`, { body: { text: 'x' } })).json() as { id: string }
  await call('POST', `/agents/${a.id}/rotate`, { token: OWNER })
  expect((await call('GET', `/a/${a.id}/${a.key}/messages/${m.id}`)).status).toBe(404)
})

test('the feed with a wrong key, an agent token or the owner token is the same 404', async () => {
  const a = await register()
  for (const key of ['wrongkey', a.agentToken, OWNER]) {
    const res = await call('GET', `/a/${a.id}/${key}/messages`)
    expect(res.status).toBe(404); expect(await res.text()).toBe(NOT_FOUND)
  }
})

test('unknown message id on a valid link is the same 404', async () => {
  const a = await register()
  const res = await call('GET', `/a/${a.id}/${a.key}/messages/nope`)
  expect(res.status).toBe(404); expect(await res.text()).toBe(NOT_FOUND)
})

test('link message view has no stderr; owner view has it', async () => {
  const a = await register()
  const m = await (await call('POST', `/a/${a.id}/${a.key}`, { body: { text: 'x' } })).json() as { id: string }
  await takeNext(a)
  await replyTo(a, m.id, { exitCode: 1, reply: 'r', stderr: 'SECRET-ERR' })
  const link = await (await call('GET', `/a/${a.id}/${a.key}/messages/${m.id}`)).text()
  const owner = await (await call('GET', `/agents/${a.id}/messages/${m.id}`, { token: OWNER })).text()
  expect(link).not.toContain('stderr'); expect(link).not.toContain('SECRET-ERR')
  expect(owner).toContain('SECRET-ERR')
})

test('owner routes reject a link key or agent token used as bearer', async () => {
  const a = await register()
  for (const t of [a.key!, a.agentToken, '', undefined]) {
    for (const [method, path] of [['GET', '/agents'], ['POST', `/agents/${a.id}/rotate`], ['DELETE', `/agents/${a.id}`],
      ['POST', `/agents/${a.id}/messages`]] as const) {
      const res = await call(method, path, { token: t, body: { text: 'x' } })
      expect(res.status).toBe(401); expect(await res.text()).toBe('{"error":"unauthorized"}')
    }
  }
  expect((await call('POST', '/agents', { token: a.agentToken, body: agentBody('zz') })).status).toBe(401)
})

test('agent routes reject owner token, link key and missing token', async () => {
  const a = await register()
  for (const t of [OWNER, a.key!, undefined])
    expect((await call('POST', `/agents/${a.id}/messages/m/reply`, { token: t, body: { exitCode: 0, reply: '', stderr: '' } })).status).toBe(401)
})

test('agent token of agent A cannot connect as agent B', async () => {
  const [a, b] = [await register(), await register()]
  expect((await (await connect(b.id, a.agentToken)).closed).code).toBe(4001)
})

test('empty text, non-JSON body and missing text are 400', async () => {
  const a = await register()
  for (const path of [`/agents/${a.id}/messages`, `/a/${a.id}/${a.key}`]) {
    const token = path.startsWith('/a/') ? undefined : OWNER
    for (const o of [{ body: { text: '' } }, { raw: 'not json' }, { body: {} }, { body: { text: 5 } }])
      expect((await call('POST', path, { token, ...o })).status).toBe(400)
  }
})

test('wait is capped: ?wait=9999 returns within MAX_WAIT_S', async () => {
  const a = await register()
  const m = await (await call('POST', `/a/${a.id}/${a.key}`, { body: { text: 'x' } })).json() as { id: string }
  const t = Date.now()
  const res = await call('GET', `/a/${a.id}/${a.key}/messages/${m.id}?wait=9999`)
  expect(res.status).toBe(200); expect(Date.now() - t).toBeLessThan(2500)
  const t2 = Date.now()
  await call('GET', `/a/${a.id}/${a.key}/messages/${m.id}?wait=abc`)
  expect(Date.now() - t2).toBeLessThan(500)
})

test('send with wait returns 200 with the finished message', async () => {
  const a = await register()
  const pending = call('POST', `/agents/${a.id}/messages?wait=1`, { token: OWNER, body: { text: 'q' } })
  const msg = await takeNext(a)
  await replyTo(a, msg.id, { exitCode: 0, reply: 'ok', stderr: '' })
  const res = await pending
  expect(res.status).toBe(200); expect(await res.json()).toMatchObject({ status: 'done', reply: 'ok' })
})

test('rate limit maps to 429 with Retry-After; oversize to 413', async () => {
  const a = await register()
  expect((await call('POST', `/a/${a.id}/${a.key}`, { body: { text: 'x'.repeat(40000) } })).status).toBe(413)
  let last: Response | undefined
  for (let i = 0; i < 31; i++) last = await call('POST', `/a/${a.id}/${a.key}`, { body: { text: 'x' } })
  expect(last!.status).toBe(429); expect(Number(last!.headers.get('retry-after'))).toBeGreaterThan(0)
})

const form = (text: string | null, ...files: File[]) => {
  const f = new FormData()
  if (text !== null) f.append('text', text)
  for (const file of files) f.append('file', file)
  return f
}
const post = (path: string, body: FormData, token?: string) =>
  worker.fetch(new Request(base + path, { method: 'POST', body, headers: token ? { Authorization: `Bearer ${token}` } : {} }))
const getFile = (path: string, token?: string) =>
  worker.fetch(new Request(base + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} }))

test('a send with files queues them, typed by name; its worker and its page fetch them, an image inline, the rest to download', async () => {
  const a = await register()
  const res = await post(`/agents/${a.id}/messages`, form('look',
    new File(['png!'], 'shot.png', { type: 'image/png' }), new File(['<script>'], '../.x.html', { type: 'text/html' })), OWNER)
  expect(res.status).toBe(202)
  const m = await res.json() as { id: string; text: string; files: unknown }
  expect(m.files).toEqual([{ name: 'shot.png', type: 'image/png', size: 4 }, { name: 'x.html', type: 'application/octet-stream', size: 8 }])
  const image = await getFile(`/agents/${a.id}/messages/${m.id}/files/0`, a.agentToken)
  expect(await image.text()).toBe('png!')
  expect([image.headers.get('Content-Type'), image.headers.get('Content-Disposition')]).toEqual(['image/png', "inline; filename*=UTF-8''shot.png"])
  expect(image.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox")
  expect(image.headers.get('X-Content-Type-Options')).toBe('nosniff')
  const page = await getFile(`/a/${a.id}/${a.key}/messages/${m.id}/files/1`)
  expect(await page.text()).toBe('<script>')
  expect([page.headers.get('Content-Type'), page.headers.get('Content-Disposition')])
    .toEqual(['application/octet-stream', "attachment; filename*=UTF-8''x.html"])
  for (const r of [await getFile(`/agents/${a.id}/messages/${m.id}/files/0`, OWNER), await getFile(`/agents/${a.id}/messages/${m.id}/files/0`)])
    expect(r.status).toBe(401)
  for (const path of [`/a/${a.id}/wrong/messages/${m.id}/files/0`, `/a/${a.id}/${a.key}/messages/${m.id}/files/2`,
    `/a/${a.id}/${a.key}/messages/${m.id}/files/x`, `/a/${a.id}/${a.key}/messages/nope/files/0`])
    expect(await (await getFile(path)).text()).toBe(NOT_FOUND)
  expect((await takeNext(a)).files).toHaveLength(2)
})

test('a download names any file safely: quotes and brackets encoded, a long emoji name cut on whole characters', async () => {
  const a = await register()
  const res = await post(`/agents/${a.id}/messages`, form('', new File(['1'], "it's (1)*.png"), new File(['2'], '😀'.repeat(100) + 'a.txt')), OWNER)
  const m = await res.json() as { id: string }
  const first = await getFile(`/agents/${a.id}/messages/${m.id}/files/0`, a.agentToken)
  expect(first.headers.get('Content-Disposition')).toBe("inline; filename*=UTF-8''it%27s%20%281%29%2A.png")
  const second = await getFile(`/agents/${a.id}/messages/${m.id}/files/1`, a.agentToken)
  expect([second.status, await second.text()]).toEqual([200, '2'])
})

test('a page sends files with no text; files over the limits are 413 and no text nor file is 400', async () => {
  const a = await register()
  const sent = await post(`/a/${a.id}/${a.key}`, form(null, new File(['x'], 'a.txt', { type: 'text/plain' })))
  expect(sent.status).toBe(202)
  expect(await sent.json()).toMatchObject({ text: '', files: [{ name: 'a.txt' }] })
  const many = Array.from({ length: 6 }, (_, i) => new File(['x'], `${i}.txt`))
  expect((await post(`/agents/${a.id}/messages`, form('hi', ...many), OWNER)).status).toBe(413)
  expect((await post(`/agents/${a.id}/messages`, form('hi', new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big')), OWNER)).status).toBe(413)
  expect((await post(`/agents/${a.id}/messages`, form(''), OWNER)).status).toBe(400)
})

test('a copy may carry file names with no text; bad file names are 400', async () => {
  const a = await register()
  const copy = (files: unknown) => call('POST', `/agents/${a.id}/copies`, { token: a.agentToken,
    body: { sourceId: 's1', text: '', createdAt: 1, origin: 'local', files } })
  expect((await copy([{ name: 'a.png', type: 'image/png', size: 3 }])).status).toBe(200)
  for (const bad of [[], [{ name: '', type: 'image/png', size: 3 }], [{ name: 'a', type: 'nope', size: 3 }],
    [{ name: 'a', type: 'image/png', size: -1 }], [{ name: 'x/a.png', type: 'image/png', size: 3 }], 'a.png'])
    expect((await copy(bad)).status).toBe(400)
})

test('every response carries no-store and no-referrer', async () => {
  const a = await register()
  for (const res of [await call('GET', '/nope'), await call('GET', '/agents'), await call('GET', `/a/${a.id}/${a.key}`),
    await replyTo(a, 'm', {})]) {
    expect(res.headers.get('cache-control')).toMatch(/^no-store(, no-transform)?$/); expect(res.headers.get('referrer-policy')).toBe('no-referrer')
  }
})

test('wrong methods and unknown routes are the standard 404', async () => {
  const a = await register()
  for (const [m, p] of [['PUT', '/agents'], ['GET', `/agents/${a.id}`], ['DELETE', `/a/${a.id}/${a.key}`], ['POST', '/'], ['GET', '/signin']] as const) {
    const res = await call(m, p, { token: OWNER })
    expect(res.status).toBe(404); expect(await res.text()).toBe(NOT_FOUND)
  }
})

test('full loop: register → link POST → worker → reply → link GET shows done and the reply', async () => {
  const a = await register()
  const m = await (await call('POST', `/a/${a.id}/${a.key}`, { body: { text: 'ping' } })).json() as { id: string }
  expect(await takeNext(a)).toMatchObject({ id: m.id, text: 'ping' })
  const rep = await replyTo(a, m.id, { exitCode: 0, reply: 'pong', stderr: '' })
  expect(rep.status).toBe(200)
  expect(await (await call('GET', `/a/${a.id}/${a.key}/messages/${m.id}`)).json()).toMatchObject({ status: 'done', reply: 'pong' })
})

test('link send with wait never exposes stderr; owner send with wait does', async () => {
  const a = await register()
  const replyWith = async (sent: Promise<Response>) => {
    const msg = await takeNext(a)
    await replyTo(a, msg.id, { exitCode: 0, reply: 'ok', stderr: 'SECRET' })
    return sent.then((r) => r.text())
  }
  const link = await replyWith(call('POST', `/a/${a.id}/${a.key}?wait=1`, { body: { text: 'x' } }))
  expect(link).toContain('"done"'); expect(link).not.toContain('SECRET'); expect(link).not.toContain('stderr')
  const owner = await replyWith(call('POST', `/agents/${a.id}/messages?wait=1`, { token: OWNER, body: { text: 'y' } }))
  expect(owner).toContain('SECRET')
})

test('isOwner rejects unset or empty owner token and empty bearer', async () => {
  expect(await isOwner('Bearer x', undefined)).toBe(false)
  expect(await isOwner('Bearer ', '')).toBe(false)
  expect(await isOwner('Bearer x', '')).toBe(false)
  expect(await isOwner('Bearer ', 'secret')).toBe(false)
  expect(await isOwner(null, 'secret')).toBe(false)
  expect(await isOwner('Bearer secret', 'secret')).toBe(true)
})

const boot = (a: { id: string }, token: string | undefined, body: unknown = { harness: 'codex' }) =>
  call('POST', `/agents/${a.id}/boot`, { token, body })

test('boot with the agent token returns a fresh token and nothing else; the old token stops working', async () => {
  const a = await register()
  const res = await boot(a, a.agentToken)
  expect(res.status).toBe(200)
  const text = await res.text()
  const b = JSON.parse(text) as { agentToken: string }
  expect(Object.keys(b).sort()).toEqual(['address', 'agentToken', 'id', 'protocol'])
  expect(b).toMatchObject({ address: a.address, id: a.id })
  expect(b.agentToken).not.toBe(a.agentToken)
  expect(text).not.toContain(a.key!); expect(text).not.toContain('/a/')
  expect((await (await connect(a.id, a.agentToken)).closed).code).toBe(4001)
  const listed = await (await call('GET', '/agents', { token: OWNER })).json() as Array<{ id: string; harness: string }>
  expect(listed.find((s) => s.id === a.id)).toMatchObject({ harness: 'codex' })
})

test('Cursor workers register and boot with the same address', async () => {
  const worker = { ...agentBody(uniq()), harness: 'cursor' }
  const registered = await call('POST', '/agents', { token: OWNER, body: worker })
  expect(registered.status).toBe(200)
  const a = await registered.json() as { id: string; address: string; agentToken: string }
  const restarted = await boot(a, a.agentToken, { harness: worker.harness })
  expect(restarted.status).toBe(200)
  expect(await restarted.json()).toMatchObject({ id: a.id, address: a.address })
  const listed = await (await call('GET', '/agents', { token: OWNER })).json() as Array<{ id: string }>
  expect(listed.find((entry) => entry.id === a.id)).toMatchObject({ harness: 'cursor' })
})

test('boot fails a running message with "agent restarted" and does not re-queue it', async () => {
  const a = await register()
  await call('POST', `/agents/${a.id}/messages`, { token: OWNER, body: { text: 'go' } })
  const m = await takeNext(a)
  await boot(a, a.agentToken)
  expect(await (await call('GET', `/agents/${a.id}/messages/${m.id}`, { token: OWNER })).json())
    .toMatchObject({ status: 'failed', error: 'agent restarted' })
  const listed = await (await call('GET', '/agents', { token: OWNER })).json() as Array<{ id: string; queued: number }>
  expect(listed.find((s) => s.id === a.id)?.queued).toBe(0)
})

test('boot rejects the link key, the owner token, another agent\'s token, a stale token and no token', async () => {
  const [a, other] = [await register(), await register()]
  const fresh = await (await boot(a, a.agentToken)).json() as { agentToken: string }
  for (const t of [a.key!, OWNER, other.agentToken, a.agentToken, '', undefined]) {
    const res = await boot(a, t)
    expect(res.status).toBe(401); expect(await res.text()).toBe('{"error":"unauthorized"}')
  }
  expect((await boot(a, fresh.agentToken)).status).toBe(200)
})

test('boot on an unknown or deleted agent is the same 401', async () => {
  const a = await register()
  await call('DELETE', `/agents/${a.id}`, { token: OWNER })
  for (const res of [await boot(a, a.agentToken), await boot({ id: 'nobody-box' }, a.agentToken)]) {
    expect(res.status).toBe(401); expect(await res.text()).toBe('{"error":"unauthorized"}')
  }
})

test('boot validates the harness like registration', async () => {
  const a = await register()
  for (const body of [{ harness: 'vim' }, {}])
    expect((await boot(a, a.agentToken, body)).status).toBe(400)
  expect((await boot(a, a.agentToken)).status).toBe(200)
})

// A message the agent's worker is running, and the worker's socket, which reports its progress.
async function runningMessage(a: Agent) {
  const sent = await (await call('POST', `/a/${a.id}/${a.key}`, { body: { text: 'long task' } })).json() as { id: string }
  const taken = await takeNext(a)
  expect(taken.id).toBe(sent.id)
  return { mid: sent.id, worker: taken.socket }
}
const progressed = async (a: Agent, mid: string) =>
  (await (await call('GET', `/agents/${a.id}/messages/${mid}`, { token: OWNER })).json() as { progress?: string[] }).progress

test('progress posted by the agent shows on the link and owner views of the running message, in order', async () => {
  const a = await register()
  const { mid, worker } = await runningMessage(a)
  progress(worker, mid, ['→ Read a.ts', 'Found it.'])
  progress(worker, mid, ['$ ls'])
  await settle()
  const link = await (await call('GET', `/a/${a.id}/${a.key}/messages/${mid}`)).json() as Record<string, unknown>
  expect(link).toMatchObject({ status: 'running', progress: ['→ Read a.ts', 'Found it.', '$ ls'], progressCount: 3 })
  expect(link).not.toHaveProperty('stderr')
  const owner = await (await call('GET', `/agents/${a.id}/messages/${mid}`, { token: OWNER })).json()
  expect(owner).toMatchObject({ progress: ['→ Read a.ts', 'Found it.', '$ ls'] })
  await replyTo(a, mid, { exitCode: 0, reply: 'done', stderr: '' })
  const done = await (await call('GET', `/a/${a.id}/${a.key}/messages/${mid}`)).json()
  expect(done).toMatchObject({ status: 'done', reply: 'done', progress: ['→ Read a.ts', 'Found it.', '$ ls'] })
})

test('progress changes only a running message', async () => {
  const a = await register()
  const { mid, worker } = await runningMessage(a)
  const queued = await (await call('POST', `/a/${a.id}/${a.key}`, { body: { text: 'later' } })).json() as { id: string }
  for (const id of [crypto.randomUUID(), queued.id]) progress(worker, id, ['x'])
  await replyTo(a, mid, { exitCode: 0, reply: 'r', stderr: '' })
  progress(worker, mid, ['x'])
  await settle()
  expect([await progressed(a, queued.id), await progressed(a, mid)]).toEqual([undefined, undefined])
})

test('progress input is validated and its storage is bounded', async () => {
  const a = await register()
  const { mid, worker } = await runningMessage(a)
  for (const lines of [undefined, [], 'x', [1], Array(51).fill('x'), Array(40).fill('y'.repeat(900))]) progress(worker, mid, lines)
  for (let i = 0; i < 40; i++) progress(worker, mid, Array(20).fill(`${i}`.padEnd(400, '.')))
  await settle()
  const m = await (await call('GET', `/a/${a.id}/${a.key}/messages/${mid}`)).json() as { progress: string[]; progressCount: number }
  expect(m.progressCount).toBe(800)
  expect(new TextEncoder().encode(m.progress.join('\n')).length).toBeLessThanOrEqual(16384)
  expect(m.progress.at(-1)).toBe('39'.padEnd(400, '.'))
})

test('a line keeps at most 500 characters and newlines inside it become spaces', async () => {
  const a = await register()
  const { mid, worker } = await runningMessage(a)
  progress(worker, mid, ['a\nb\r\nc', 'z'.repeat(600)])
  await settle()
  const m = await (await call('GET', `/a/${a.id}/${a.key}/messages/${mid}`)).json() as { progress: string[] }
  expect(m.progress).toEqual(['a b c', 'z'.repeat(500)])
})

test('a GET with since returns as soon as the message has more progress lines; without since it still waits for the end', async () => {
  const a = await register()
  const { mid, worker } = await runningMessage(a)
  const url = `/a/${a.id}/${a.key}/messages/${mid}`
  const t0 = Date.now()
  const timed = (p: Promise<Response>) => p.then(async (r) => ({ ms: Date.now() - t0, body: await r.json() }))
  const woken = timed(call('GET', `${url}?wait=1&since=0`))
  const plain = timed(call('GET', `${url}?wait=1`))
  await new Promise((r) => setTimeout(r, 150))
  progress(worker, mid, ['step'])
  const w = await woken, p = await plain
  expect(w.ms).toBeLessThan(800)
  expect(w.body).toMatchObject({ status: 'running', progress: ['step'], progressCount: 1 })
  expect(p.ms).toBeGreaterThanOrEqual(900)
  expect(await (await call('GET', `${url}?wait=1&since=0`)).json()).toMatchObject({ progressCount: 1 })
  const t1 = Date.now()
  await call('GET', `${url}?wait=1&since=1`)
  expect(Date.now() - t1).toBeGreaterThanOrEqual(900)
})

type Frame = { rev: number; messages: Array<{ id: string; text: string; status: string; progress?: string[] }> }
const pageSocket = (a: Agent, since = 0, build = PAGE_BUILD) => watch(`/a/${a.id}/${a.key}/feed?since=${since}&build=${build}`)
const pageSend = async (a: Agent, text: string) => await (await call('POST', `/a/${a.id}/${a.key}`, { body: { text } })).json() as { id: string }

test('a page socket first gets the agent\'s messages from any sender, oldest first, without stderr', async () => {
  const a = await register()
  await call('POST', `/agents/${a.id}/messages`, { token: OWNER, body: { text: 'from the cli' } })
  await pageSend(a, 'from a phone')
  await replyTo(a, (await takeNext(a)).id, { exitCode: 1, reply: 'r', stderr: 'SECRET-ERR' })
  const raw = await (await pageSocket(a)).next()
  expect(raw).not.toContain('SECRET-ERR')
  const f = JSON.parse(raw) as Frame
  expect(f.messages.map((m) => [m.text, m.status])).toEqual([['from the cli', 'failed'], ['from a phone', 'queued']])
  expect(f.rev).toBeGreaterThan(0)
})

test('a page socket first gets the latest 20 messages', async () => {
  const a = await register()
  for (let i = 0; i < 22; i++) await pageSend(a, `m${i}`)
  expect((await (await pageSocket(a)).json<Frame>()).messages.map((m) => m.text)).toEqual(Array.from({ length: 20 }, (_, i) => `m${i + 2}`))
})

test('a page socket opened at a revision is sent only what changes after it, as it changes, progress included', async () => {
  const a = await register()
  await pageSend(a, 'old')
  const { rev } = await (await pageSocket(a)).json<Frame>()
  const w = await pageSocket(a, rev)
  await settle()
  expect(w.frames).toEqual([])
  const taken = await takeNext(a)
  expect((await w.json<Frame>()).messages.map((m) => [m.text, m.status])).toEqual([['old', 'running']])
  progress(taken.socket, taken.id, ['→ Read a.txt'])
  expect((await w.json<Frame>()).messages).toMatchObject([{ id: taken.id, progress: ['→ Read a.txt'] }])
  await replyTo(a, taken.id, { exitCode: 0, reply: 'ok', stderr: '' })
  expect((await w.json<Frame>()).messages.map((m) => [m.text, m.status])).toEqual([['old', 'done']])
})

test('a page from another build is closed with the reload code and the current build', async () => {
  expect(await (await pageSocket(await register(), 0, 'old')).closed).toEqual({ code: 4002, reason: PAGE_BUILD })
})

test('a wrong key, a rotated link and a removed agent close the page socket as gone', async () => {
  const a = await register()
  expect((await (await watch(`/a/${a.id}/wrong-key/feed?build=${PAGE_BUILD}`)).closed).code).toBe(4004)
  const open = await pageSocket(a)
  await call('POST', `/agents/${a.id}/rotate`, { token: OWNER })
  expect((await open.closed).code).toBe(4004)
  expect((await (await pageSocket(a)).closed).code).toBe(4004)
  const b = await register()
  const watching = await pageSocket(b)
  await call('DELETE', `/agents/${b.id}`, { token: OWNER })
  expect((await watching.closed).code).toBe(4004)
})

test('a page socket answers pings and cannot act as the worker', async () => {
  const a = await register()
  const w = await pageSocket(a)
  await w.next()
  const queued = await pageSend(a, 'for the worker')
  expect((await w.json<Frame>()).messages).toMatchObject([{ id: queued.id, status: 'queued' }])
  ready(w)
  w.ws.send('ping')
  expect(await w.next()).toBe('pong')
  expect((await takeNext(a)).id).toBe(queued.id)
})

const copy = (a: Agent, body: object, o: { token?: string } = { token: a.agentToken }) =>
  call('POST', `/agents/${a.id}/copies`, { token: o.token, body })
const copyBody = { sourceId: 'src-1', text: 'hi', createdAt: 1, origin: 'local' }
// What the agent's page is first sent on its socket.
async function feedOf(a: Agent) {
  const page = frames(await worker.fetch(new Request(`${base}/a/${a.id}/${a.key}/feed?build=${PAGE_BUILD}`, upgrade)))
  const { messages } = await page.json<{ messages: Array<Record<string, unknown>> }>()
  page.ws.close()
  return messages
}

test('a copy appears in the feed as running with its origin, takes progress, and settles with a reply', async () => {
  const a = await register()
  const res = await copy(a, copyBody)
  expect(res.status).toBe(200)
  const m = await res.json() as { id: string; status: string; origin: string; text: string }
  expect(m).toMatchObject({ status: 'running', origin: 'local', text: 'hi' })
  progress(await connect(a.id, a.agentToken), m.id, ['→ Read a'])
  await settle()
  const done = await (await copy(a, { ...copyBody, reply: { exitCode: 0, reply: 'ok', stderr: '' } })).json() as Record<string, unknown>
  expect(done).toMatchObject({ id: m.id, status: 'done', reply: 'ok', origin: 'local', progress: ['→ Read a'] })
  const feed = await feedOf(a)
  expect(feed.filter((x) => x.id === m.id)).toEqual([expect.objectContaining({ status: 'done', origin: 'local' })])
})

test('copies are never handed to the worker and do not count as queued', async () => {
  const a = await register()
  await copy(a, copyBody)
  const worker = await connect(a.id, a.agentToken)
  ready(worker)
  await settle()
  expect(worker.frames).toEqual([])
  const list = await (await call('GET', '/agents', { token: OWNER })).json() as Array<{ id: string; queued: number }>
  expect(list.find((s) => s.id === a.id)?.queued).toBe(0)
})

test('a copy needs the agent token and a valid body', async () => {
  const a = await register()
  expect((await copy(a, copyBody, {})).status).toBe(401)
  expect((await copy(a, copyBody, { token: OWNER })).status).toBe(401)
  for (const bad of [{ ...copyBody, origin: 'x' }, { ...copyBody, sourceId: undefined }, { ...copyBody, sourceId: 'x'.repeat(65) },
    { ...copyBody, createdAt: 'now' }, { ...copyBody, reply: { reply: 1 } }])
    expect((await copy(a, bad)).status).toBe(400)
  expect((await copy(a, { ...copyBody, text: 'x'.repeat(32769) })).status).toBe(413)
})

test('a turn typed in the terminal is copied with its origin; a line is done at once, never failed, and takes no reply or files', async () => {
  const a = await register()
  const typed = await (await copy(a, { ...copyBody, sourceId: 'prompt-1', origin: 'terminal',
    reply: { exitCode: 0, reply: 'ok', stderr: '' } })).json()
  expect(typed).toMatchObject({ status: 'done', origin: 'terminal', reply: 'ok' })
  const lineBody = { sourceId: 'line-1', text: 'new Claude Code session', createdAt: 2, origin: 'line' }
  expect(await (await copy(a, lineBody)).json()).toMatchObject({ status: 'done', origin: 'line', finishedAt: 2 })
  for (const more of [{ reply: { exitCode: 0, reply: '', stderr: '' } }, { files: [{ name: 'a.png', type: 'image/png', size: 3 }] }])
    expect((await copy(a, { ...lineBody, sourceId: 'line-2', ...more })).status).toBe(400)
  ready(await connect(a.id, a.agentToken))
  await settle()
  expect((await feedOf(a)).map((m) => [m.origin, m.status])).toEqual([['terminal', 'done'], ['line', 'done']])
})

test('a copy with a reply creates a finished message in one call, and the model it names is the agent\'s', async () => {
  const a = await register()
  const m = await (await copy(a, { ...copyBody, origin: 'remote',
    reply: { exitCode: 1, reply: '', stderr: '', error: 'boom', model: 'gpt-6.2' } })).json() as Record<string, unknown>
  expect(m).toMatchObject({ status: 'failed', error: 'boom', origin: 'remote' })
  expect(await feedOf(a)).toEqual([expect.objectContaining({ id: m.id, status: 'failed' })])
  expect(await modelOf(a)).toBe('gpt-6.2')
})

const modelOf = async (a: Agent) =>
  ((await (await call('GET', '/agents', { token: OWNER })).json()) as Array<{ id: string; model?: string }>).find((s) => s.id === a.id)?.model

test('a reply may name the model the harness used, as one short line of text', async () => {
  const a = await register()
  await pageSend(a, 'hi')
  const mid = (await takeNext(a)).id
  for (const model of ['', ' lead', 'a\nb', 'x'.repeat(101), 5])
    expect((await replyTo(a, mid, { exitCode: 0, reply: 'ok', stderr: '', model })).status).toBe(400)
  expect(await modelOf(a)).toBeUndefined()
  expect((await replyTo(a, mid, { exitCode: 0, reply: 'ok', stderr: '', model: 'claude-opus-5-5' })).status).toBe(200)
  expect(await modelOf(a)).toBe('claude-opus-5-5')
})

test('a reply may name the folder the harness worked in, as a path of at most 1024 characters', async () => {
  const a = await register()
  await pageSend(a, 'hi')
  const mid = (await takeNext(a)).id
  for (const workdir of ['', 'x'.repeat(1025), 5])
    expect((await replyTo(a, mid, { exitCode: 0, reply: 'ok', stderr: '', workdir })).status).toBe(400)
  expect((await replyTo(a, mid, { exitCode: 0, reply: 'ok', stderr: '', workdir: '/repo/wt' })).status).toBe(200)
  const listed = (await (await call('GET', '/agents', { token: OWNER })).json()) as Array<{ id: string; workdir?: string }>
  expect(listed.find((s) => s.id === a.id)?.workdir).toBe('/repo/wt')
})

test('a message sent through this server has no origin', async () => {
  const a = await register()
  await call('POST', `/a/${a.id}/${a.key}`, { body: { text: 'here' } })
  expect((await feedOf(a))[0]).not.toHaveProperty('origin')
})

test('the sandbox a worker reports on register is listed with the agent, and one that is not a short text is 400', async () => {
  const name = uniq()
  for (const sandbox of ['', 'x'.repeat(81), true])
    expect(await (await call('POST', '/agents', { token: OWNER, body: { ...agentBody(uniq()), sandbox } })).json()).toEqual({ error: 'invalid sandbox' })
  expect((await call('POST', '/agents', { token: OWNER, body: { ...agentBody(name), sandbox: 'read-only' } })).status).toBe(200)
  const listed = (await (await call('GET', '/agents', { token: OWNER })).json()) as Array<{ address: string; sandbox?: string }>
  expect(listed.find((s) => s.address.startsWith(`${name}@`))?.sandbox).toBe('read-only')
})

test('what a worker says its agent is for is listed with the agent, and one that is blank or over 300 characters is 400', async () => {
  const name = uniq()
  for (const about of ['', ' ', 'x'.repeat(301), 1])
    expect(await (await call('POST', '/agents', { token: OWNER, body: { ...agentBody(uniq()), about } })).json()).toEqual({ error: 'invalid about' })
  expect((await call('POST', '/agents', { token: OWNER, body: { ...agentBody(name), about: 'The iOS app, in SwiftUI' } })).status).toBe(200)
  const listed = (await (await call('GET', '/agents', { token: OWNER })).json()) as Array<{ address: string; about?: string }>
  expect(listed.find((s) => s.address.startsWith(`${name}@`))?.about).toBe('The iOS app, in SwiftUI')
})

test('POST /agents with a 2000-character cwd, bad links or a bad version is 400', async () => {
  const long = await call('POST', '/agents', { token: OWNER, body: { ...agentBody(uniq()), cwd: 'x'.repeat(2000) } })
  expect(long.status).toBe(400)
  expect(await long.json()).toEqual({ error: 'invalid cwd' })
  for (const links of [[], ['moon'], 'local'])
    expect(await (await call('POST', '/agents', { token: OWNER, body: { ...agentBody(uniq()), links } })).json()).toEqual({ error: 'invalid links' })
  for (const version of ['', 7, 'x'.repeat(33), '1.0 beta'])
    expect(await (await call('POST', '/agents', { token: OWNER, body: { ...agentBody(uniq()), version } })).json()).toEqual({ error: 'invalid version' })
  const a = await register()
  const boot = await call('POST', `/agents/${a.id}/boot`, { token: a.agentToken, body: { harness: 'claude', cwd: 5 } })
  expect(boot.status).toBe(400)
})

test('register and boot pass the folder and addresses to the agent list', async () => {
  const name = uniq()
  const res = await call('POST', '/agents', { token: OWNER, body: { ...agentBody(name), cwd: '/w', links: ['local'] } })
  const { id } = await res.json() as { id: string }
  const list = await (await call('GET', '/agents', { token: OWNER })).json() as Array<{ id: string; cwd?: string; links?: string[] }>
  expect(list.find((s) => s.id === id)).toMatchObject({ cwd: '/w', links: ['local'] })
})

test('a copy from an older worker, carrying the group a message was sent with, is taken without it', async () => {
  const a = await register()
  const copy = { sourceId: 'gsrc', text: 'hi', createdAt: 1, origin: 'local', group: { id: 'g-ok', to: ['x@y'] } }
  const res = await call('POST', `/agents/${a.id}/copies`, { token: a.agentToken, body: copy })
  expect(res.status).toBe(200)
  expect(await res.json()).not.toHaveProperty('group')
})

test('a Durable Objects free-tier error answers 503 until 00:00 UTC', async () => {
  const { default: relay } = await import('../src/index')
  const overQuota = () => Promise.reject(new Error('Exceeded allowed duration in Durable Objects free tier.'))
  const namespace = { idFromName: () => ({}), get: () => new Proxy({}, { get: () => overQuota }) }
  const env = { AGENT: namespace, DIRECTORY: namespace, OWNER_TOKEN: OWNER } as unknown as Parameters<typeof relay.fetch>[1]
  const res = await relay.fetch(new Request(`${base}/agents`, { headers: { Authorization: `Bearer ${OWNER}` } }), env)
  expect(res.status).toBe(503)
  expect(await res.json()).toEqual({ error: 'The server is over its Cloudflare free-tier limit until 00:00 UTC' })
  const now = new Date()
  const toMidnight = (Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime()) / 1000
  expect(Math.abs(Number(res.headers.get('Retry-After')) - toMidnight)).toBeLessThan(5)
})

test('a single-owner server has no account routes', async () => {
  for (const [m, p] of [['POST', '/auth/logout'], ['POST', '/auth/everywhere'], ['GET', '/account'], ['DELETE', '/account'],
    ['POST', '/account/checkout'], ['POST', '/account/portal'], ['POST', '/billing/webhook']] as const)
    expect((await call(m, p, { token: OWNER })).status).toBe(404)
})

test('a single-owner server has no GitHub sign-in', async () => {
  for (const [m, p] of [['POST', '/auth/device'], ['POST', '/auth/device/poll'], ['GET', '/auth/github'], ['GET', '/auth/callback']] as const)
    expect((await call(m, p)).status).toBe(404)
})

test('plain http is sent to https, except on the local server and on one set to plain http', async () => {
  const { default: server } = await import('../src/index')
  const env = { HTTP: '1' } as unknown as Parameters<typeof server.fetch>[1]
  expect((await server.fetch(new Request('http://server.test/nothing'), env)).status).toBe(404)
  const res = await worker.fetch(new Request('http://server.test/auth/github?x=1', { method: 'POST', redirect: 'manual' }))
  expect(res.status).toBe(308)
  expect(res.headers.get('Location')).toBe('https://server.test/auth/github?x=1')
  for (const host of ['localhost:8787', '127.0.0.1:8787', '[::1]:8787']) {
    expect((await worker.fetch(new Request(`http://${host}/nothing`))).status).toBe(404)
  }
})
