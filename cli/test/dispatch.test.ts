import { expect, test } from 'vitest'
import { Desk, pick, type Request } from '../src/dispatch.js'
import { MAX_TEXT_BYTES, utf8Bytes } from '../src/protocol/limits.js'
import type { AgentStatus } from '../src/protocol/types.js'
import { agent, fakeServer } from './fake-server.js'

const roster = [agent('dispatch-hub', true), agent('ios-air', true, { about: 'The Mile iOS app', cwd: '/work/Mile' }),
  agent('web-my-box', true, { address: 'web@my-box', about: 'The blog, in Next.js' }), agent('old-box', false, { about: 'Asleep' })]
const routing = { 'dispatch-hub': () => ({ reply: '{"agent":"ios-air","why":"it is the iOS app."}\nFix the crash in the trip list.' }),
  'ios-air': () => ({ reply: 'ios did it' }), 'web-my-box': () => ({ reply: 'web did it' }) }
const LIST = ' Online now:\n- `ios@air`: The Mile iOS app\n- `web@my-box`: The blog, in Next.js\n\nStart a message with one of these addresses to send it there.'
const BRIEF = 'The dispatcher\'s brief of what was said before this request:'
const SAID = 'What was said before this request, oldest first:'

test('the dispatcher is asked about the agents online beside itself; the one it names takes the request, with the brief under its answer', async () => {
  const { server, sent } = fakeServer(roster, { 'dispatch-hub': () => ({ reply: 'Thinking…\n{"agent":"ios-air","why":"it is the iOS app"}\n```\nUse km.\nAdd a test.\n```' }) })
  expect(await pick(server, 'dispatch-hub', roster, (ask) => `${ask}The trip list crashes on iOS`))
    .toEqual({ agent: roster[1], why: 'it is the iOS app', brief: '```\nUse km.\nAdd a test.\n```' })
  expect(sent.map((s) => s.id)).toEqual(['dispatch-hub'])
  const asked = sent[0].text
  expect(asked).toContain('The trip list crashes on iOS')
  expect(asked).toContain('"about":"The Mile iOS app"')
  expect(asked).toContain('"folder":"Mile"')
  expect(asked).toContain('web-my-box')
  expect(asked).not.toContain('old-box')
  expect(asked).not.toContain('"id":"dispatch-hub"')
})

test('the first answer in the reply counts, and an agent it does not list, or none, is no pick', async () => {
  const said = (reply: string) => pick(fakeServer(roster, { 'dispatch-hub': () => ({ reply }) }).server, 'dispatch-hub', roster, (ask) => `${ask}x`)
  expect(await said('I pick {"agent":"web-my-box","why":"blog"}\nbrief {"agent":"ios-air"}')).toMatchObject({ agent: roster[2], brief: 'brief {"agent":"ios-air"}' })
  expect(await said('{"agent":"ios-air"}')).toEqual({ agent: roster[1], why: '', brief: '' })
  expect(await said('{"agent":null,"why":"nothing here builds Android."}\nno one')).toEqual({ agent: null, why: 'nothing here builds Android' })
  expect(await said('{"agent":"old-box"}')).toEqual({ agent: null, why: 'the dispatcher named no agent online' })
  expect((await said('I would pick the iOS one.')).agent).toBeNull()
})

test('no one is picked, and why is said, when no agent is online or the dispatcher is offline or fails', async () => {
  const asks = async (all: AgentStatus[], replies: Parameters<typeof fakeServer>[1] = {}) => {
    const { server, sent } = fakeServer(all, replies)
    const { agent: picked, why } = await pick(server, 'dispatch-hub', all, (ask) => `${ask}x`)
    return { picked, why, asked: sent.length }
  }
  expect(await asks([agent('dispatch-hub', true), agent('old-box', false)])).toEqual({ picked: null, why: 'no agent is online', asked: 0 })
  expect(await asks([agent('dispatch-hub', false), roster[1]])).toEqual({ picked: null, why: 'the dispatcher dispatch@hub is not online', asked: 0 })
  expect(await asks([roster[1]])).toMatchObject({ why: 'the dispatcher dispatch-hub is not online' })
  expect(await asks(roster, { 'dispatch-hub': () => ({ status: 'failed', error: 'turn timed out' }) }))
    .toEqual({ picked: null, why: 'the dispatcher dispatch@hub failed: turn timed out', asked: 1 })
})

function desk(agents = roster, replies: Parameters<typeof fakeServer>[1] = routing) {
  const { server, sent } = fakeServer(agents, replies)
  const said: string[] = [], logged: string[] = []
  const d = new Desk(server, 'dispatch-hub', (l) => logged.push(l))
  const take = (text: string, more: Partial<Request> = {}) => d.take({ text, say: async (m) => { said.push(m) }, ...more })
  return { take, sent, said, logged }
}

test('a request goes to the dispatcher, then to the agent it picks with its brief: the desk says who took it and why, then the reply', async () => {
  const h = desk()
  await h.take('The trip list crashes')
  expect(h.sent[0]).toMatchObject({ id: 'dispatch-hub', waitS: 60 })
  expect(h.sent[0].text.endsWith('\n\nThe request:\nThe trip list crashes')).toBe(true)
  expect(h.sent[1]).toEqual({ id: 'ios-air', text: `${BRIEF}\nFix the crash in the trip list.\n\nThe request:\nThe trip list crashes`, waitS: 0 })
  expect(h.said).toEqual(['**ios@air** is on it: it is the iOS app', 'ios did it'])
})

test('the dispatcher reads the conversation the request came from and who asks; the agent reads the brief, then that conversation and the request', async () => {
  const h = desk()
  const before = async () => [{ from: 'alice', text: 'the trip list shows miles' }, { from: 'bob', text: 'it should be km' }]
  await h.take('please do what we just discussed', { from: 'carol', before })
  expect(h.sent[0].text.endsWith(`\n\n${SAID}\nalice: the trip list shows miles\nbob: it should be km\n\nThe request, from carol:\nplease do what we just discussed`)).toBe(true)
  expect(h.sent[1].text).toBe(`${BRIEF}\nFix the crash in the trip list.\n\n${SAID}\nalice: the trip list shows miles\nbob: it should be km\n\nThe request, from carol:\nplease do what we just discussed`)

  await h.take('and the map', { from: 'carol', before })
  expect(h.sent.map((s) => s.id)).toEqual(['dispatch-hub', 'ios-air', 'dispatch-hub', 'ios-air'])
})

test('a dispatcher that writes no brief leaves the agent the conversation alone', async () => {
  const h = desk(roster, { ...routing, 'dispatch-hub': () => ({ reply: '{"agent":"ios-air","why":"iOS"}' }) })
  await h.take('do it', { from: 'carol', before: async () => [{ from: 'alice', text: 'use km' }] })
  expect(h.sent[1].text).toBe(`${SAID}\nalice: use km\n\nThe request, from carol:\ndo it`)
  await h.take('do it')
  expect(h.sent.at(-1)?.text).toBe('do it')
})

test('a request that starts with an address goes there without the dispatcher, with the conversation it came from', async () => {
  const h = desk()
  await h.take('Web@My-Box: fix the RSS feed', { from: 'dan', before: async () => [{ from: 'alice', text: 'the feed is stale' }] })
  expect(h.sent).toEqual([{ id: 'web-my-box', text: `${SAID}\nalice: the feed is stale\n\nThe request, from dan:\nfix the RSS feed`, waitS: 0 }])
  expect(h.said).toEqual(['**web@my-box** is on it.', 'web did it'])
  await h.take('web@my-box, again')
  expect(h.sent.at(-1)).toMatchObject({ id: 'web-my-box', text: 'again' })
})

test('an agent named while offline is told so and takes the request when it is back', async () => {
  const h = desk(roster, { 'old-box': () => ({ reply: 'awake now' }) })
  await h.take('old@box: wake up')
  expect(h.sent).toEqual([{ id: 'old-box', text: 'wake up', waitS: 0 }])
  expect(h.said).toEqual(['**old@box** is offline; it takes this when it is back.', 'awake now'])
})

test('when no agent takes a request the desk says why and who is online; an unknown address gets the same list', async () => {
  const none = desk(roster, { 'dispatch-hub': () => ({ reply: '{"agent":null,"why":"nothing builds Android."}' }) })
  await none.take('Build the Android app')
  expect(none.said).toEqual([`No agent takes this: nothing builds Android.${LIST}`])
  expect(none.sent).toHaveLength(1)

  const offline = desk(roster.map((a) => a.id === 'dispatch-hub' ? agent('dispatch-hub', false) : a))
  await offline.take('crash')
  expect(offline.said).toEqual([`No agent takes this: the dispatcher dispatch@hub is not online.${LIST}`])
  await offline.take('ios@air: crash')
  expect(offline.said.slice(-2)).toEqual(['**ios@air** is on it.', 'ios did it'])

  const unknown = desk()
  await unknown.take('nope@air: do x')
  expect(unknown.said).toEqual([`No agent is called nope@air on team.test.${LIST}`])
  expect(unknown.sent).toHaveLength(0)

  const alone = desk([agent('dispatch-hub', true)])
  await alone.take('anyone?')
  expect(alone.said).toEqual(['No agent takes this: no agent is online.'])
})

test('a brief is cut to its start, in half the room at most, and the conversation to its latest messages, each whole, so each message fits', async () => {
  const said = Array.from({ length: 4000 }, (_, i) => ({ from: `u${i}`, text: `${'字'.repeat(10)}\nand more` }))
  const h = desk(roster, { ...routing, 'dispatch-hub': () => ({ reply: `{"agent":"ios-air"}\nSTART ${'字'.repeat(20000)} END` }) })
  await h.take('go', { before: async () => said })
  const [asked, told] = h.sent.map((s) => s.text)
  for (const text of [asked, told]) {
    expect(text).toContain('(earlier messages left out)\nu')
    expect(text.endsWith(`u3999: ${said[3999].text}\n\nThe request:\ngo`)).toBe(true)
    expect(text).not.toContain('u0:')
  }
  expect(told.startsWith(`${BRIEF}\nSTART 字`)).toBe(true)
  const [brief, conversation] = told.split(`\n\n${SAID}\n`).map(utf8Bytes)
  expect(Math.abs(brief - conversation)).toBeLessThan(200)
  for (const text of [asked, told]) expect(MAX_TEXT_BYTES - utf8Bytes(text)).toBeLessThan(100)
})

test('a request is still taken when its conversation cannot be read; a failed turn, an empty request and an error are said, and the error logged', async () => {
  const unread = desk()
  await unread.take('go', { from: 'carol', before: async () => { throw new Error('Slack conversations.replies: missing_scope') } })
  expect(unread.sent[0].text.endsWith('\n\nThe request, from carol:\ngo')).toBe(true)
  expect(unread.logged).toEqual(['What was said before a request could not be read: Slack conversations.replies: missing_scope'])
  expect(unread.said).toEqual(['**ios@air** is on it: it is the iOS app', 'ios did it'])

  const failed = desk(roster, { ...routing, 'ios-air': () => ({ status: 'failed', error: 'turn timed out' }) })
  await failed.take('crash')
  expect(failed.said.at(-1)).toBe('**ios@air** failed: turn timed out')

  const empty = desk()
  await empty.take('  ')
  expect(empty.said).toEqual([expect.stringContaining('Tell me what to do')])
  expect(empty.sent).toHaveLength(0)

  const { server } = fakeServer(roster, routing)
  server.client.list = async () => { throw new Error('fetch failed') }
  const said: string[] = [], logged: string[] = []
  await new Desk(server, 'dispatch-hub', (l) => logged.push(l)).take({ text: 'crash', say: async (m) => { said.push(m) } })
  expect(said).toEqual(['Something went wrong: fetch failed'])
  expect(logged).toEqual(['A request was not answered: fetch failed'])
})
