import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { main } from '../src/cli.js'
import type { Io } from '../src/commands/command.js'
import { writeLogins } from '../src/state/login.js'
import { parts, poster } from '../src/slack/api.js'
import type { Desk, Say } from '../src/dispatch.js'
import { plain, requests, type SlackEvent } from '../src/slack/bot.js'
import { listen } from '../src/slack/socket.js'

const BOT = 'UBOT'
const mention = (text: string, more: Partial<SlackEvent> = {}): SlackEvent =>
  ({ type: 'app_mention', user: 'UALICE', text: `<@${BOT}> ${text}`, channel: 'C1', ts: '1.1', ...more })

// The desk echoes what it is given, so a test sees the conversation and the text Slack's way in hands it.
function slack() {
  const taken: Array<{ conversation: string; text: string }> = [], posts: Array<{ channel: string; thread: string; text: string }> = []
  const desk = { take: async (conversation: string, text: string, say: Say) => { taken.push({ conversation, text }); await say(`took: ${text}`) } }
  const request = requests(desk as unknown as Desk, BOT, async (channel, thread, text) => { posts.push({ channel, thread, text }) })
  return { request, taken, posts }
}

test('a mention is a request without its mention, its thread is the conversation, and what is said is posted there', async () => {
  const h = slack()
  await h.request(mention('The trip list crashes'))
  await h.request(mention('and the map too', { ts: '1.5', thread_ts: '1.1' }))
  await h.request(mention('something else', { ts: '2.1' }))
  expect(h.taken).toEqual([{ conversation: 'C1:1.1', text: 'The trip list crashes' }, { conversation: 'C1:1.1', text: 'and the map too' },
    { conversation: 'C1:2.1', text: 'something else' }])
  expect(h.posts).toEqual([{ channel: 'C1', thread: '1.1', text: 'took: The trip list crashes' }, { channel: 'C1', thread: '1.1', text: 'took: and the map too' },
    { channel: 'C1', thread: '2.1', text: 'took: something else' }])
})

test('a direct message is a request too, with a file or not; the bot\'s own messages, other bots, edits and channel chatter are not', async () => {
  const h = slack()
  const dm = (more: Partial<SlackEvent>): SlackEvent => ({ type: 'message', channel_type: 'im', user: 'UALICE', text: 'ship it', channel: 'D1', ts: '3.1', ...more })
  await h.request(dm({}))
  await h.request(dm({ subtype: 'file_share', ts: '3.2' }))
  expect(h.taken).toEqual([{ conversation: 'D1:3.1', text: 'ship it' }, { conversation: 'D1:3.2', text: 'ship it' }])
  for (const e of [mention('x', { user: BOT }), mention('x', { bot_id: 'B1' }), mention('x', { subtype: 'message_changed' }), mention('x', { user: undefined }),
    dm({ channel_type: 'channel' }), dm({ subtype: 'message_deleted' })]) await h.request(e)
  expect(h.taken).toHaveLength(2)
})

test('Slack\'s mentions, links and escapes are read as plain text', () => {
  expect(plain(`<@${BOT}> see <https://x.test/a|the doc> &amp; fix a &lt;b&gt; <@UOTHER>`, BOT)).toBe('see https://x.test/a & fix a <b> <@UOTHER>')
})

test('a long reply is posted in parts split at lines, each as a markdown block', async () => {
  expect(parts('a'.repeat(10))).toEqual(['a'.repeat(10)])
  expect(parts(`${'a'.repeat(8)}\n${'b'.repeat(8)}`, 10)).toEqual(['a'.repeat(8), 'b'.repeat(8)])
  expect(parts('c'.repeat(25), 10)).toEqual(['c'.repeat(10), 'c'.repeat(10), 'c'.repeat(5)])
  const calls: Array<{ url: string; body: Record<string, unknown>; auth: string }> = []
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)), auth: (init.headers as Record<string, string>).Authorization })
    return Response.json({ ok: true })
  }) as unknown as typeof fetch
  await poster(fetcher, 'xoxb-1')('C1', '1.1', `${'a'.repeat(6000)}\n${'b'.repeat(6000)}`)
  expect(calls.map((c) => [c.url, c.auth, c.body.channel, c.body.thread_ts, (c.body.blocks as Array<{ text: string }>)[0].text.length]))
    .toEqual([['https://slack.com/api/chat.postMessage', 'Bearer xoxb-1', 'C1', '1.1', 6000], ['https://slack.com/api/chat.postMessage', 'Bearer xoxb-1', 'C1', '1.1', 6000]])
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
