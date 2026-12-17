import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { main } from '../src/cli.js'
import type { Io } from '../src/commands/command.js'
import { writeLogins } from '../src/state/login.js'
import { parts, threads } from '../src/slack/api.js'
import type { Desk, Request } from '../src/dispatch.js'
import { requests, Slack, type SlackEvent } from '../src/slack/bot.js'
import { listen } from '../src/slack/socket.js'

const BOT = 'UBOT'
const mention = (text: string, more: Partial<SlackEvent> = {}): SlackEvent =>
  ({ type: 'app_mention', user: 'UALICE', text: `<@${BOT}> ${text}`, channel: 'C1', ts: '100.5', ...more })

// Slack's Web API, answering each method from what the test gives it and keeping every call's form.
type Call = { method: string; token: string; args: Record<string, string> }
function api(answers: Record<string, (args: Record<string, string>) => unknown> = {}) {
  const calls: Call[] = []
  const users: Record<string, object> = { UALICE: { name: 'alice.w', real_name: 'Alice W', profile: { display_name: 'alice' } },
    UBOB: { name: 'bob', real_name: 'Bob B', profile: { display_name: '' } }, UBOT: { name: 'volo' } }
  const fetcher = (async (url: string, init: RequestInit) => {
    const method = url.replace('https://slack.com/api/', ''), args = Object.fromEntries(init.body as URLSearchParams)
    calls.push({ method, token: (init.headers as Record<string, string>).Authorization, args })
    if (method === 'users.info') return Response.json(users[args.user] ? { ok: true, user: users[args.user] } : { ok: false, error: 'user_not_found' })
    return Response.json(answers[method] ? { ok: true, ...answers[method](args) as object } : { ok: true })
  }) as unknown as typeof fetch
  return { fetcher, calls, of: (method: string) => calls.filter((c) => c.method === method).map((c) => c.args) }
}

const lines = async (r: Request) => (await r.before!()).map((s) => `${s.from}: ${s.text}`).join('\n')

// The desk keeps each request it is handed, shows that it has it and says one thing back, unless take does otherwise.
function slack(answers?: Parameters<typeof api>[0], take = async (r: Request) => { await r.show('on it'); await r.say(`took: ${r.text}`) }) {
  const a = api(answers), taken: Request[] = [], posts: Array<{ channel: string; thread: string; text: string }> = [], working: string[] = []
  const desk = { take: async (r: Request) => { taken.push(r); await take(r) } }
  const request = requests(desk as unknown as Desk, new Slack(a.fetcher, 'xoxb-1', BOT), (channel, thread) => ({
    say: async (text) => { posts.push({ channel, thread, text }) }, show: async (text) => { working.push(`${thread}: ${text}`) },
    clear: async () => { working.push(`${thread}: cleared`) } }))
  return { ...a, request, taken, posts, working }
}

test('a mention is a request without its mention, from whoever wrote it; what is said is posted in its thread', async () => {
  const h = slack()
  await h.request(mention('The trip list crashes'))
  await h.request(mention('and the map too', { ts: '100.9', thread_ts: '100.5', user: 'UBOB' }))
  await h.request(mention('something else', { ts: '200.1', user: 'UNOBODY' }))
  expect(h.taken.map(({ text, from }) => ({ text, from }))).toEqual([{ text: 'The trip list crashes', from: 'alice' },
    { text: 'and the map too', from: 'Bob B' }, { text: 'something else', from: 'UNOBODY' }])
  expect(h.posts).toEqual([{ channel: 'C1', thread: '100.5', text: 'took: The trip list crashes' }, { channel: 'C1', thread: '100.5', text: 'took: and the map too' },
    { channel: 'C1', thread: '200.1', text: 'took: something else' }])
  expect(h.of('users.info')).toEqual([{ user: 'UALICE' }, { user: 'UBOB' }, { user: 'UNOBODY' }])
})

test('what the desk shows while it has a request is cleared once it is done with it, however that ended', async () => {
  const h = slack()
  await h.request(mention('The trip list crashes'))
  expect(h.working).toEqual(['100.5: on it', '100.5: cleared'])
  const failing = slack(undefined, async (r) => { await r.show('on it'); throw new Error('the desk broke') })
  await expect(failing.request(mention('again', { ts: '200.1' }))).rejects.toThrow('the desk broke')
  expect(failing.working).toEqual(['200.1: on it', '200.1: cleared'])
})

test('a direct message is a request too, with a file or not; the bot\'s own messages, other bots, edits and channel chatter are not', async () => {
  const h = slack()
  const dm = (more: Partial<SlackEvent>): SlackEvent => ({ type: 'message', channel_type: 'im', user: 'UALICE', text: 'ship it', channel: 'D1', ts: '3.1', ...more })
  await h.request(dm({}))
  await h.request(dm({ subtype: 'file_share', ts: '3.2' }))
  expect(h.posts.map((p) => [p.channel, p.thread, p.text])).toEqual([['D1', '3.1', 'took: ship it'], ['D1', '3.2', 'took: ship it']])
  for (const e of [mention('x', { user: BOT }), mention('x', { bot_id: 'B1' }), mention('x', { subtype: 'message_changed' }), mention('x', { user: undefined }),
    dm({ channel_type: 'channel' }), dm({ subtype: 'message_deleted' })]) await h.request(e)
  expect(h.taken).toHaveLength(2)
})

test('a message without a mention is overheard in a thread the bot has posted in, read once; in another thread, outside one or with a mention it is not', async () => {
  const answered = [{ ts: '100.1', user: 'UALICE', text: `<@${BOT}> the trip list shows miles` }, { ts: '100.2', user: BOT, bot_id: 'B0', text: '**ios@air**:\n\nfixed' }]
  const h = slack({ 'conversations.replies': ({ ts }) => ({ messages: ts === '100.1' ? answered : [{ ts: '200.1', user: 'UALICE', text: 'lunch?' }] }) })
  const reply = (text: string, more: Partial<SlackEvent> = {}): SlackEvent =>
    ({ type: 'message', channel_type: 'channel', user: 'UBOB', text, channel: 'C1', ts: '100.3', thread_ts: '100.1', ...more })
  await h.request(reply('and the map too'))
  expect(h.taken.map(({ text, from, overheard }) => ({ text, from, overheard }))).toEqual([{ text: 'and the map too', from: 'Bob B', overheard: true }])
  expect(await lines(h.taken[0])).toBe('alice: the trip list shows miles\nvolo: **ios@air**:\n\nfixed')
  expect(h.of('conversations.replies')).toEqual([{ channel: 'C1', latest: '100.3', ts: '100.1', limit: '999' }])

  for (const e of [reply('me too', { ts: '200.2', thread_ts: '200.1' }), reply('hello', { thread_ts: undefined }), reply(`<@${BOT}> and that`)]) await h.request(e)
  expect(h.taken).toHaveLength(1)
  expect(h.of('conversations.replies')).toHaveLength(2)
  await h.request(mention('and that', { ts: '100.5', thread_ts: '100.1' }))
  expect(h.taken[1].overheard).toBe(false)

  const unread = slack({ 'conversations.replies': () => ({ ok: false, error: 'missing_scope' }) })
  await expect(unread.request(reply('and the map too'))).rejects.toThrow('missing_scope')
  expect(unread.taken).toHaveLength(0)
})

test('before a request in a thread comes the thread up to it, each message under its writer\'s name, the bot\'s own posts too', async () => {
  const thread = [{ ts: '100.1', user: 'UALICE', text: 'the trip list shows miles' }, { ts: '100.2', user: 'UBOB', text: '<@UALICE> it should be km &amp; <https://x.test/spec|the spec> says so' },
    { ts: '100.3', user: 'UBOB', subtype: 'channel_join', text: 'joined' }, { ts: '100.4', user: 'UALICE', text: '' },
    { ts: '100.5', user: 'UALICE', text: `<@${BOT}> do it` }, { ts: '100.6', user: BOT, bot_id: 'B0', text: 'took: do it' },
    { ts: '100.7', bot_id: 'B9', username: 'ci', subtype: 'bot_message', text: 'build failed' }, { ts: '100.8', user: 'UBOB', text: 'also the map' },
    { ts: '100.9', user: 'UALICE', text: `<@${BOT}> and that` }, { ts: '101.0', user: 'UBOB', text: 'later' }]
  const h = slack({ 'conversations.replies': () => ({ messages: thread }) })
  await h.request(mention('do it', { ts: '100.5', thread_ts: '100.1' }))
  expect(await lines(h.taken[0])).toBe('alice: the trip list shows miles\nBob B: @alice it should be km & https://x.test/spec says so')
  await h.request(mention('and that', { ts: '100.9', thread_ts: '100.1' }))
  expect(await lines(h.taken[1])).toBe('alice: the trip list shows miles\nBob B: @alice it should be km & https://x.test/spec says so\n' +
    'alice: do it\nvolo: took: do it\nci: build failed\nBob B: also the map')
  expect(h.of('conversations.replies')[0]).toEqual({ channel: 'C1', latest: '100.5', ts: '100.1', limit: '999' })
  expect(h.calls.every((c) => c.token === 'Bearer xoxb-1')).toBe(true)
})

test('before a request that starts a thread comes the channel\'s last day, at most 50 messages, oldest first', async () => {
  const h = slack({ 'conversations.history': () => ({ messages: [{ ts: '99000.2', user: 'UBOB', text: 'second' }, { ts: '99000.1', user: 'UALICE', text: 'first' }] }) })
  await h.request(mention('do what we said', { ts: '100000.5' }))
  expect(await lines(h.taken[0])).toBe('alice: first\nBob B: second')
  expect(h.of('conversations.history')).toEqual([{ channel: 'C1', latest: '100000.5', oldest: '13600.5', limit: '50' }])
})

test('a long reply is posted in parts split at lines, each as a markdown block', async () => {
  expect(parts('a'.repeat(10))).toEqual(['a'.repeat(10)])
  expect(parts(`${'a'.repeat(8)}\n${'b'.repeat(8)}`, 10)).toEqual(['a'.repeat(8), 'b'.repeat(8)])
  expect(parts('c'.repeat(25), 10)).toEqual(['c'.repeat(10), 'c'.repeat(10), 'c'.repeat(5)])
  const h = api()
  await threads(h.fetcher, 'xoxb-1', () => {})('C1', '1.1').say(`${'a'.repeat(6000)}\n${'b'.repeat(6000)}`)
  expect(h.of('chat.postMessage').map((a) => [a.channel, a.thread_ts, a.unfurl_links, JSON.parse(a.blocks)])).toEqual([
    ['C1', '1.1', 'false', [{ type: 'markdown', text: 'a'.repeat(6000) }]], ['C1', '1.1', 'false', [{ type: 'markdown', text: 'b'.repeat(6000) }]]])
})

test('the working message is one message in the thread: posted, edited when what it shows changes, and deleted when cleared', async () => {
  const h = api({ 'chat.postMessage': () => ({ ts: '1.2' }) })
  const thread = threads(h.fetcher, 'xoxb-1', () => {})('C1', '1.1')
  await thread.show('Finding the agent for this…')
  await thread.show('**ios@air** is on it.')
  await thread.show('**ios@air** is on it.')
  await thread.say('**ios@air**:\n\ndone')
  await thread.clear()
  const markdown = (text: string) => JSON.stringify([{ type: 'markdown', text }])
  expect(h.calls.map((c) => [c.method, c.args])).toEqual([
    ['chat.postMessage', { channel: 'C1', thread_ts: '1.1', unfurl_links: 'false', text: 'Finding the agent for this…', blocks: markdown('Finding the agent for this…') }],
    ['chat.update', { channel: 'C1', ts: '1.2', text: '**ios@air** is on it.', blocks: markdown('**ios@air** is on it.') }],
    ['chat.postMessage', expect.objectContaining({ thread_ts: '1.1', text: '**ios@air**:\n\ndone' })],
    ['chat.delete', { channel: 'C1', ts: '1.2' }]])
})

test('a working message Slack refuses is tried again the next time, and one it will not delete is logged', async () => {
  let refuse = true
  const logged: string[] = []
  const h = api({ 'chat.postMessage': () => refuse ? { ok: false, error: 'ratelimited' } : { ts: '1.2' },
    'chat.update': () => ({ ok: false, error: 'edit_window_closed' }), 'chat.delete': () => ({ ok: false, error: 'message_not_found' }) })
  const thread = threads(h.fetcher, 'xoxb-1', (l) => logged.push(l))('C1', '1.1')
  await expect(thread.show('on it')).rejects.toThrow('Slack chat.postMessage: ratelimited')
  refuse = false
  await thread.show('on it')
  await expect(thread.show('on it\nWorking for 10s')).rejects.toThrow('Slack chat.update: edit_window_closed')
  await thread.clear()
  expect(h.calls.map((c) => c.method)).toEqual(['chat.postMessage', 'chat.postMessage', 'chat.update', 'chat.delete'])
  expect(logged).toEqual(['A working message was not removed: Slack chat.delete: message_not_found'])
})

// A Socket Mode socket that the test drives: it opens at once and records what the bot sends.
class FakeSocket extends EventTarget {
  static all: FakeSocket[] = []
  sent: string[] = []
  constructor(readonly url: string) { super(); FakeSocket.all.push(this) }
  send(s: string) { this.sent.push(s) }
  close() { this.dispatchEvent(new Event('close')) }
  push(frame: unknown) { this.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(frame) })) }
}

test('Socket Mode: each envelope is acknowledged, an event is handled once, and a socket that worked is replaced at once', async () => {
  FakeSocket.all = []
  let opened = 0
  const fetcher = (async (url: string) => {
    expect(url).toBe('https://slack.com/api/apps.connections.open')
    return Response.json({ ok: true, url: `wss://slack.test/${++opened}` })
  }) as unknown as typeof fetch
  const events: SlackEvent[] = [], waits: number[] = [], stop = new AbortController()
  const done = listen({ appToken: 'xapp-1', fetch: fetcher, WebSocket: FakeSocket as unknown as typeof WebSocket, signal: stop.signal,
    onEvent: (e) => events.push(e), log: () => {}, sleep: async (ms) => { waits.push(ms) } })
  await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(1))
  const ws = FakeSocket.all[0], event = mention('hi')
  ws.push({ type: 'hello' })
  ws.push({ type: 'events_api', envelope_id: 'E1', payload: { event_id: 'Ev1', event } })
  ws.push({ type: 'events_api', envelope_id: 'E2', payload: { event_id: 'Ev1', event } })
  expect(ws.sent).toEqual(['{"envelope_id":"E1"}', '{"envelope_id":"E2"}'])
  expect(events).toEqual([event])
  ws.push({ type: 'disconnect', reason: 'refresh_requested' })
  await vi.waitFor(() => expect(FakeSocket.all.map((s) => s.url)).toEqual(['wss://slack.test/1', 'wss://slack.test/2']))
  expect(waits).toEqual([])
  stop.abort()
  await done
})

test('Socket Mode opens no socket once it is stopped while asking Slack for one', async () => {
  FakeSocket.all = []
  const stop = new AbortController()
  const fetcher = (async () => { stop.abort(); return Response.json({ ok: true, url: 'wss://slack.test/late' }) }) as unknown as typeof fetch
  await listen({ appToken: 'xapp-1', fetch: fetcher, WebSocket: FakeSocket as unknown as typeof WebSocket, signal: stop.signal,
    onEvent: () => {}, log: () => {}, sleep: async () => {} })
  expect(FakeSocket.all).toHaveLength(0)
})

test('Socket Mode stops on a token Slack refuses, and retries while Slack cannot be reached', async () => {
  const refused = (async () => Response.json({ ok: false, error: 'invalid_auth' })) as unknown as typeof fetch
  await expect(listen({ appToken: 'xapp-1', fetch: refused, WebSocket: FakeSocket as unknown as typeof WebSocket,
    signal: new AbortController().signal, onEvent: () => {}, log: () => {}, sleep: async () => {} })).rejects.toThrow('Slack apps.connections.open: invalid_auth')
  const stop = new AbortController(), logged: string[] = [], waits: number[] = []
  let tries = 0
  const unreachable = (async () => { if (++tries === 3) stop.abort(); throw new Error('fetch failed') }) as unknown as typeof fetch
  await listen({ appToken: 'xapp-1', fetch: unreachable, WebSocket: FakeSocket as unknown as typeof WebSocket, signal: stop.signal,
    onEvent: () => {}, log: (l) => logged.push(l), sleep: async (ms) => { waits.push(ms) } })
  expect(logged).toEqual(Array(3).fill('Slack is not reachable: fetch failed'))
  expect(waits).toEqual([1000, 2000])
})

test('volo slack needs a dispatcher, both Slack tokens and a login, then answers as the bot until stopped', async () => {
  const home = mkdtempSync(join(tmpdir(), 'volo-slack-'))
  process.env.VOLO_HOME = home
  try {
    const run = (argv: string[], env: NodeJS.ProcessEnv, extra: Partial<Io> = {}) => {
      const out: string[] = [], err: string[] = []
      const io: Io = { stdout: (s) => out.push(s), stderr: (s) => err.push(s), isTTY: false, env, ...extra }
      return main(['slack', ...argv], io).then((code) => ({ code, out: out.join(''), err: err.join('') }))
    }
    const tokens = { SLACK_APP_TOKEN: 'xapp-1', SLACK_BOT_TOKEN: 'xoxb-1' }
    expect(await run([], tokens)).toMatchObject({ code: 2, err: expect.stringContaining('slack needs --dispatcher') })
    expect(await run(['--dispatcher', 'dispatch@hub'], { SLACK_BOT_TOKEN: 'xoxb-1' })).toMatchObject({ code: 1, err: expect.stringContaining('SLACK_APP_TOKEN') })
    expect(await run(['--dispatcher', 'dispatch@hub'], tokens)).toMatchObject({ code: 1, err: expect.stringContaining('not logged in to a server') })

    writeLogins([{ relay: 'https://team.test', ownerToken: 'OWNER' }])
    FakeSocket.all = []
    const stop = new AbortController()
    const fetcher = (async (url: string) => url.endsWith('/auth.test') ? Response.json({ ok: true, user_id: BOT, user: 'volo' })
      : Response.json({ ok: true, url: 'wss://slack.test/1' })) as unknown as typeof fetch
    const running = run(['--dispatcher', 'dispatch@hub'], tokens, { serverStop: stop.signal, fetch: fetcher, WebSocket: FakeSocket as unknown as typeof WebSocket })
    await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(1))
    stop.abort()
    expect(await running).toEqual({ code: 0, err: '',
      out: 'Answering Slack as @volo, for the agents on team.test; dispatch@hub picks who takes each request (Ctrl-C to stop).\n' })
  } finally {
    delete process.env.VOLO_HOME
    rmSync(home, { recursive: true, force: true })
  }
})
