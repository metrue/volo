import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'
import { chatBuild, chatPage } from '../src/pages/chat'
import { PAGE_BUILD, page } from '../src/pages/agent'

const worker = (exports as unknown as { default: Fetcher }).default
const base = 'https://server.test'

async function registerAgent(name: string) {
  const res = await worker.fetch(new Request(`${base}/agents`, {
    method: 'POST',
    headers: { Authorization: 'Bearer owner-secret' },
    body: JSON.stringify({ name, machine: 'box', harness: 'claude' }),
  }))
  const j = await res.json() as { url: string }
  return new URL(j.url).pathname
}

test('GET /a/:id/:key returns html naming the address and the CSP header', async () => {
  const path = await registerAgent('pagey')
  const res = await worker.fetch(new Request(base + path))
  expect(res.status).toBe(200)
  expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
  expect(res.headers.get('Content-Security-Policy'))
    .toBe("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'")
  expect(res.headers.get('Cache-Control')).toBe('no-store, no-transform')
  expect(res.headers.get('Referrer-Policy')).toBe('no-referrer')
  const html = await res.text()
  expect(html).toContain('<h1 class="title">pagey@box</h1>')
  expect(html).toContain('<textarea')
})

test('the scripts of an agent page and the chat compile', () => {
  for (const html of [page('a@b'), chatPage()]) {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])
    expect(scripts.length).toBeGreaterThan(0)
    for (const script of scripts) expect(() => new Function(script)).not.toThrow()
  }
})

test('page source never uses innerHTML, document.write or insertAdjacentHTML', () => {
  const html = page('a@b')
  for (const banned of ['innerHTML', 'outerHTML', 'document.write', 'insertAdjacentHTML'])
    expect(html).not.toContain(banned)
  expect(html).toContain('textContent')
})

test('page loads nothing from outside the origin', () => {
  expect(page('a@b')).not.toMatch(/https?:\/\/|<link|<img|<iframe|src=|href=/i)
})

test('an address is HTML-escaped in the heading', () => {
  const html = page('<b>@x')
  expect(html).toContain('&lt;b&gt;@x')
  expect(html).not.toContain('<b>@x')
  expect(page(`"'&`)).toContain('&quot;&#39;&amp;')
})

test('wrong key gets the JSON 404, not the page', async () => {
  const path = await registerAgent('pagey2')
  const res = await worker.fetch(new Request(base + path.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))))
  expect(res.status).toBe(404)
  expect(await res.text()).toBe('{"error":"not found"}')
  expect(res.headers.get('Content-Security-Policy')).toBeNull()
})

test('the page watches one socket from its last revision and pings it', () => {
  const html = page('a@b')
  expect(html).toContain("live(function () { return '/feed?since=' + rev + '&build=' + build; }, '/messages', show, gone);")
  expect(html).toContain("ws.send('ping')")
  expect(html).not.toContain('localStorage')
})

test('the page carries the build the server stamps on feed responses', async () => {
  const path = await registerAgent('pagey3')
  const html = await (await worker.fetch(new Request(base + path))).text()
  const feed = await worker.fetch(new Request(base + path + '/messages'))
  expect(html).toContain(`<body data-build="${PAGE_BUILD}">`)
  expect(feed.status).toBe(204)
  expect(feed.headers.get('X-Volo-Build')).toBe(PAGE_BUILD)
})

test('the page marks a copied turn with where it was sent from', () => {
  const html = page('a@b')
  expect(html).toContain('ORIGINS[m.origin]')
  expect(html).toContain("local: 'sent locally'")
  expect(html).toContain("remote: 'sent remotely'")
})

test('the chat never uses innerHTML, document.write or insertAdjacentHTML', () => {
  const html = chatPage()
  for (const banned of ['innerHTML', 'outerHTML', 'document.write', 'insertAdjacentHTML'])
    expect(html).not.toContain(banned)
  expect(html).toContain('textContent')
})

test('the chat loads nothing from outside the origin', () => {
  expect(chatPage()).not.toMatch(/<link|<img|<iframe|src=/i)
})

test('the chat inlines its logic', () => {
  const html = chatPage()
  expect(html).toContain('function roomStatus(')
  expect(html).toContain('function cardState(')
  expect(html).not.toContain('__name(')
})

test('the chat carries the build the server stamps on feed responses', async () => {
  const res = await worker.fetch(new Request(`${base}/signin`, { method: 'POST', headers: { Authorization: 'Bearer owner-secret' } }))
  const signin = await worker.fetch(new Request((await res.json() as { url: string }).url, { redirect: 'manual' }))
  const Cookie = signin.headers.get('Set-Cookie')!.split(';')[0]
  const html = await (await worker.fetch(new Request(`${base}/`, { headers: { Cookie } }))).text()
  const feed = await worker.fetch(new Request(`${base}/d/feed`, { headers: { Cookie } }))
  expect(html).toContain(`<body data-build="${chatBuild()}">`)
  expect(feed.headers.get('X-Volo-Build')).toBe(chatBuild())
})
