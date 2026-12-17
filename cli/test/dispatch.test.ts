import { expect, test, vi } from 'vitest'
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

function desk(agents = roster, replies: Parameters<typeof fakeServer>[1] = routing, waited?: (s: number) => void) {
  const { server, sent } = fakeServer(agents, replies, waited)
  const said: string[] = [], shown: string[] = [], logged: string[] = []
  const d = new Desk(server, 'dispatch-hub', (l) => logged.push(l))
  const take = (text: string, more: Partial<Request> = {}) =>
    d.take({ text, say: async (m) => { said.push(m) }, show: async (m) => { shown.push(m) }, ...more })
  return { take, server, sent, said, shown, logged }
}

test('a request goes to the dispatcher, then to the agent it picks with its brief: the desk shows who has it and why, then says the reply under its address', async () => {
  const h = desk()
  await h.take('The trip list crashes')
  expect(h.sent[0]).toMatchObject({ id: 'dispatch-hub', waitS: 0 })
  expect(h.sent[0].text.endsWith('\n\nThe request:\nThe trip list crashes')).toBe(true)
  expect(h.sent[1]).toEqual({ id: 'ios-air', text: `${BRIEF}\nFix the crash in the trip list.\n\nThe request:\nThe trip list crashes`, waitS: 0 })
  expect(h.shown).toEqual(['Finding the agent for this…', '**ios@air** is on it: it is the iOS app'])
  expect(h.said).toEqual(['**ios@air**:\n\nios did it'])
})

test('while they wait the asker is shown for how long the dispatcher has looked and the agent has worked, or waited in its inbox: every ten seconds for a minute, then every minute', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const waits: number[] = []
    const h = desk(roster, { 'dispatch-hub': (_, read) => read < 2 ? { status: 'running' } : routing['dispatch-hub'](),
      'ios-air': (_, read) => read < 2 ? { status: 'queued' } : read < 9 ? { status: 'running' } : { reply: 'ios did it' } },
    (s) => { waits.push(s); vi.advanceTimersByTime(s * 1000) })
    await h.take('The trip list crashes')
    expect(h.shown).toEqual(['Finding the agent for this…', 'Finding the agent for this… 10s', 'Finding the agent for this… 20s',
      '**ios@air** is on it: it is the iOS app',
      ...['10s', '20s'].map((t) => `**ios@air** is on it: it is the iOS app\nWaiting in its inbox for ${t}`),
      ...['10s', '20s', '30s', '40s', '50s', '1m', '2m'].map((t) => `**ios@air** is on it: it is the iOS app\nWorking for ${t}`)])
    expect(waits).toEqual([...Array(10).fill(10), 60])
  } finally {
    vi.useRealTimers()
  }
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
  expect(h.shown).toEqual(['**web@my-box** is on it.'])
  expect(h.said).toEqual(['**web@my-box**:\n\nweb did it'])
  await h.take('web@my-box, again')
  expect(h.sent.at(-1)).toMatchObject({ id: 'web-my-box', text: 'again' })
})

test('an agent named while offline is shown to be, and takes the request when it is back', async () => {
  const h = desk(roster, { 'old-box': (_, read) => read < 2 ? { status: 'queued' } : read < 3 ? { status: 'running' } : { reply: 'awake now' } })
  await h.take('old@box: wake up')
  expect(h.sent).toEqual([{ id: 'old-box', text: 'wake up', waitS: 0 }])
  expect(h.shown).toEqual([...Array(3).fill('**old@box** is offline; it takes this when it is back.'), '**old@box** is on it.'])
  expect(h.said).toEqual(['**old@box**:\n\nawake now'])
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
  expect(offline.said.at(-1)).toBe('**ios@air**:\n\nios did it')

  const unknown = desk()
  await unknown.take('nope@air: do x')
  expect(unknown.said).toEqual([`No agent is called nope@air on team.test.${LIST}`])
  expect(unknown.sent).toHaveLength(0)

  const alone = desk([agent('dispatch-hub', true)])
  await alone.take('anyone?')
  expect(alone.said).toEqual(['No agent takes this: no agent is online.'])
})

test('what was overheard goes to the dispatcher, whatever it starts with, and nothing is shown or said until an agent has it; when none does it is left alone, and that is logged', async () => {
  const waits: number[] = []
  const h = desk(roster, { ...routing, 'dispatch-hub': (_, read) => read < 2 ? { status: 'running' } : routing['dispatch-hub']() }, (s) => waits.push(s))
  await h.take('and the map too', { overheard: true, from: 'bob', before: async () => [{ from: 'alice', text: 'the trip list crashes' }] })
  expect(h.sent[0].text).toContain(']\n\nNobody addressed this request to the agents: they overheard it.')
  expect(h.sent[0].text.endsWith(`\n\n${SAID}\nalice: the trip list crashes\n\nThe request, from bob:\nand the map too`)).toBe(true)
  expect(h.sent[1].text.startsWith(BRIEF)).toBe(true)
  expect(waits).toEqual([60, 60])
  expect(h.shown).toEqual(['**ios@air** is on it: it is the iOS app'])
  expect(h.said).toEqual(['**ios@air**:\n\nios did it'])
  await h.take('The trip list crashes')
  expect(h.sent.at(-2)?.text).not.toContain('Nobody addressed')
  await h.take('web@my-box: fix the RSS feed', { overheard: true })
  expect(h.sent.slice(-2).map((s) => s.id)).toEqual(['dispatch-hub', 'ios-air'])
  expect(h.sent.at(-1)?.text.endsWith('The request:\nweb@my-box: fix the RSS feed')).toBe(true)

  const chatter = desk(roster, { 'dispatch-hub': () => ({ reply: '{"agent":null,"why":"they are thanking each other."}' }) })
  await chatter.take('thanks!', { overheard: true })
  await chatter.take('  ', { overheard: true })
  expect(chatter).toMatchObject({ said: [], shown: [], logged: ['What was overheard was left alone: they are thanking each other'] })
  expect(chatter.sent).toHaveLength(1)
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

test('a request is still taken when its conversation cannot be read, and answered when what it shows cannot be shown; a failed turn, an empty request and an error are said, and the error logged, which is all that happens to one overheard', async () => {
  const unread = desk()
  await unread.take('go', { from: 'carol', before: async () => { throw new Error('Slack conversations.replies: missing_scope') } })
  expect(unread.sent[0].text.endsWith('\n\nThe request, from carol:\ngo')).toBe(true)
  expect(unread.logged).toEqual(['What was said before a request could not be read: Slack conversations.replies: missing_scope'])
  expect(unread.said).toEqual(['**ios@air**:\n\nios did it'])

  const unshown = desk()
  await unshown.take('crash', { show: async () => { throw new Error('Slack chat.update: ratelimited') } })
  expect(unshown.logged).toEqual(Array(2).fill('What a request shows was not shown: Slack chat.update: ratelimited'))
  expect(unshown.said).toEqual(['**ios@air**:\n\nios did it'])

  const failed = desk(roster, { ...routing, 'ios-air': () => ({ status: 'failed', error: 'turn timed out' }) })
  await failed.take('crash')
  expect(failed.said.at(-1)).toBe('**ios@air** failed: turn timed out')

  const empty = desk()
  await empty.take('  ')
  expect(empty.said).toEqual([expect.stringContaining('Tell me what to do')])
  expect(empty.sent).toHaveLength(0)

  const broken = desk()
  broken.server.client.list = async () => { throw new Error('fetch failed') }
  await broken.take('crash')
  expect(broken.said).toEqual(['Something went wrong: fetch failed'])
  expect(broken.logged).toEqual(['A request was not answered: fetch failed'])
  await broken.take('thanks!', { overheard: true })
  expect(broken.said).toHaveLength(1)
  expect(broken.logged).toEqual(Array(2).fill('A request was not answered: fetch failed'))
})
