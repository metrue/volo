import { expect, test } from 'vitest'
import { Desk, pick, type Request } from '../src/dispatch.js'
import type { AgentStatus } from '../src/protocol/types.js'
import { agent, fakeServer } from './fake-server.js'

const roster = [agent('dispatch-hub', true), agent('ios-air', true, { about: 'The Mile iOS app', cwd: '/work/Mile' }),
  agent('web-my-box', true, { address: 'web@my-box', about: 'The blog, in Next.js' }), agent('old-box', false, { about: 'Asleep' })]
const routing = { 'dispatch-hub': () => ({ reply: '{"agent":"ios-air","why":"it is the iOS app."}' }),
  'ios-air': (t: string) => ({ reply: `ios did: ${t}` }), 'web-my-box': (t: string) => ({ reply: `web did: ${t}` }) }
const LIST = ' Online now:\n- `ios@air`: The Mile iOS app\n- `web@my-box`: The blog, in Next.js\n\nStart a message with one of these addresses to send it there.'

test('the dispatcher is asked about the agents online beside itself, and the one it names takes the request', async () => {
  const { server, sent } = fakeServer(roster, { 'dispatch-hub': () => ({ reply: 'Thinking…\n{"agent":"ios-air","why":"it is the iOS app"}' }) })
  expect(await pick(server, 'dispatch-hub', roster, (ask) => `${ask}The trip list crashes on iOS`)).toEqual({ agent: roster[1], why: 'it is the iOS app' })
  expect(sent.map((s) => s.id)).toEqual(['dispatch-hub'])
  const asked = sent[0].text
  expect(asked).toContain('The trip list crashes on iOS')
  expect(asked).toContain('"about":"The Mile iOS app"')
  expect(asked).toContain('"folder":"Mile"')
  expect(asked).toContain('web-my-box')
  expect(asked).not.toContain('old-box')
  expect(asked).not.toContain('"id":"dispatch-hub"')
})

test('the last answer in the reply counts, and an agent it does not list, or none, is no pick', async () => {
  const said = (reply: string) => pick(fakeServer(roster, { 'dispatch-hub': () => ({ reply }) }).server, 'dispatch-hub', roster, (ask) => `${ask}x`)
  expect((await said('{"agent":"ios-air"} no, {"agent":"web-my-box","why":"blog"}')).agent?.id).toBe('web-my-box')
  expect(await said('{"agent":null,"why":"nothing here builds Android."}')).toEqual({ agent: null, why: 'nothing here builds Android' })
  expect(await said('{"agent":"old-box"}')).toEqual({ agent: null, why: 'the dispatcher named no agent online' })
  expect((await said('I would pick the iOS one.')).agent).toBeNull()
})

test('no one is picked, and why is said, when no agent is online or the dispatcher is offline or fails', async () => {
  const asks = async (all: AgentStatus[], replies: Parameters<typeof fakeServer>[1] = {}) => {
    const { server, sent } = fakeServer(all, replies)
    return { ...await pick(server, 'dispatch-hub', all, (ask) => `${ask}x`), asked: sent.length }
  }
  expect(await asks([agent('dispatch-hub', true), agent('old-box', false)])).toEqual({ agent: null, why: 'no agent is online', asked: 0 })
  expect(await asks([agent('dispatch-hub', false), roster[1]])).toEqual({ agent: null, why: 'the dispatcher dispatch@hub is not online', asked: 0 })
  expect(await asks([roster[1]])).toMatchObject({ why: 'the dispatcher dispatch-hub is not online' })
  expect(await asks(roster, { 'dispatch-hub': () => ({ status: 'failed', error: 'turn timed out' }) }))
    .toEqual({ agent: null, why: 'the dispatcher dispatch@hub failed: turn timed out', asked: 1 })
})

function desk(agents = roster, replies: Parameters<typeof fakeServer>[1] = routing) {
  const { server, sent } = fakeServer(agents, replies)
  const said: string[] = [], logged: string[] = []
  const d = new Desk(server, 'dispatch-hub', (l) => logged.push(l))
  const take = (conversation: string, text: string, more: Partial<Request> = {}) =>
    d.take({ conversation, text, say: async (m) => { said.push(m) }, ...more })
  return { take, sent, said, logged }
}

test('a request goes to the agent the dispatcher picks: the desk says who took it and why, then its reply', async () => {
  const h = desk()
  await h.take('t1', 'The trip list crashes')
  expect(h.sent).toEqual([expect.objectContaining({ id: 'dispatch-hub' }), { id: 'ios-air', text: 'The trip list crashes', waitS: 0 }])
  expect(h.said).toEqual(['**ios@air** is on it: it is the iOS app', 'ios did: The trip list crashes'])
})

test('a conversation stays with its agent, and a request that starts with an address goes there without the dispatcher', async () => {
  const h = desk()
  await h.take('t1', 'The trip list crashes')
  await h.take('t1', 'and the map too')
  expect(h.sent.map((s) => s.id)).toEqual(['dispatch-hub', 'ios-air', 'ios-air'])
  expect(h.said.slice(-2)).toEqual(['**ios@air** is on it.', 'ios did: and the map too'])
  await h.take('t2', 'Web@My-Box: fix the RSS feed')
  expect(h.sent.at(-1)).toMatchObject({ id: 'web-my-box', text: 'fix the RSS feed' })
  expect(h.said.slice(-2)).toEqual(['**web@my-box** is on it.', 'web did: fix the RSS feed'])
  await h.take('t2', 'more')
  expect(h.sent.at(-1)?.id).toBe('web-my-box')
  await h.take('t1', 'web@my-box, take over')
  await h.take('t1', 'thanks')
  expect(h.sent.at(-1)).toMatchObject({ id: 'web-my-box', text: 'thanks' })
})

test('an agent named while offline is told so and takes the request when it is back', async () => {
  const h = desk(roster, { 'old-box': () => ({ reply: 'awake now' }) })
  await h.take('t1', 'old@box: wake up')
  expect(h.sent).toEqual([{ id: 'old-box', text: 'wake up', waitS: 0 }])
  expect(h.said).toEqual(['**old@box** is offline; it takes this when it is back.', 'awake now'])
})

test('when no agent takes a request the desk says why and who is online; an unknown address gets the same list', async () => {
  const none = desk(roster, { 'dispatch-hub': () => ({ reply: '{"agent":null,"why":"nothing builds Android."}' }) })
  await none.take('t1', 'Build the Android app')
  expect(none.said).toEqual([`No agent takes this: nothing builds Android.${LIST}`])
  expect(none.sent).toHaveLength(1)

  const offline = desk(roster.map((a) => a.id === 'dispatch-hub' ? agent('dispatch-hub', false) : a))
  await offline.take('t1', 'crash')
  expect(offline.said).toEqual([`No agent takes this: the dispatcher dispatch@hub is not online.${LIST}`])
  await offline.take('t1', 'ios@air: crash')
  expect(offline.said.slice(-2)).toEqual(['**ios@air** is on it.', 'ios did: crash'])

  const unknown = desk()
  await unknown.take('t1', 'nope@air: do x')
  expect(unknown.said).toEqual([`No agent is called nope@air on team.test.${LIST}`])
  expect(unknown.sent).toHaveLength(0)

  const alone = desk([agent('dispatch-hub', true)])
  await alone.take('t1', 'anyone?')
  expect(alone.said).toEqual(['No agent takes this: no agent is online.'])
})

test('a failed turn, an empty request and an error are said in the conversation, and the error is logged', async () => {
  const failed = desk(roster, { ...routing, 'ios-air': () => ({ status: 'failed', error: 'turn timed out' }) })
  await failed.take('t1', 'crash')
  expect(failed.said.at(-1)).toBe('**ios@air** failed: turn timed out')

  const empty = desk()
  await empty.take('t1', '  ')
  expect(empty.said).toEqual([expect.stringContaining('Tell me what to do')])
  expect(empty.sent).toHaveLength(0)

  const { server } = fakeServer(roster, routing)
  server.client.list = async () => { throw new Error('fetch failed') }
  const said: string[] = [], logged: string[] = []
  await new Desk(server, 'dispatch-hub', (l) => logged.push(l)).take({ conversation: 't1', text: 'crash', say: async (m) => { said.push(m) } })
  expect(said).toEqual(['Something went wrong: fetch failed'])
  expect(logged).toEqual(['A request was not answered: fetch failed'])
})

test('the dispatcher and the agent are told what was said before the request and who asks; a follow-up brings only what is new', async () => {
  const h = desk()
  const afters: Array<string | undefined> = []
  const before = (said: string) => async (after?: string) => { afters.push(after); return said }
  await h.take('t1', 'please do what we just discussed', { from: 'carol', mark: '10', before: before('alice: the trip list shows miles\nbob: it should be km') })
  const told = 'What was said before this request, oldest first:\nalice: the trip list shows miles\nbob: it should be km\n\n' +
    'The request, from carol:\nplease do what we just discussed'
  expect(h.sent[0].text.endsWith(`\n\n${told}`)).toBe(true)
  expect(h.sent[1]).toMatchObject({ id: 'ios-air', text: told })

  await h.take('t1', 'and the map', { from: 'carol', mark: '20', before: before('bob: the map is blank too') })
  expect(h.sent.at(-1)?.text).toBe('What was said before this request, oldest first:\nbob: the map is blank too\n\nThe request, from carol:\nand the map')
  await h.take('t1', 'web@my-box: take over', { from: 'dan', mark: '30', before: before('everything so far') })
  expect(h.sent.at(-1)).toMatchObject({ id: 'web-my-box', text: 'What was said before this request, oldest first:\neverything so far\n\nThe request, from dan:\ntake over' })
  await h.take('t1', 'thanks', { mark: '40', before: before('') })
  expect(h.sent.at(-1)?.text).toBe('thanks')
  expect(afters).toEqual([undefined, '10', undefined, '30'])
})

test('what was said before is cut to its latest lines to fit a message, and a request is still taken when it cannot be read', async () => {
  const h = desk()
  const lines = Array.from({ length: 2000 }, (_, i) => `u${i}: ${'字'.repeat(10)}`)
  await h.take('t1', 'go', { before: async () => lines.join('\n') })
  for (const { text } of h.sent) {
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(32768)
    expect(text).toContain('(earlier messages left out)\nu')
    expect(text).toContain(`${lines.at(-1)}\n\nThe request:\ngo`)
    expect(text).not.toContain('u0:')
  }
  expect(new TextEncoder().encode(h.sent[1].text).length).toBeGreaterThan(16000)

  const unread = desk()
  await unread.take('t1', 'go', { from: 'carol', before: async () => { throw new Error('Slack conversations.replies: missing_scope') } })
  expect(unread.sent.at(-1)).toMatchObject({ id: 'ios-air', text: 'The request, from carol:\ngo' })
  expect(unread.logged).toEqual(['What was said before a request could not be read: Slack conversations.replies: missing_scope'])
  expect(unread.said).toEqual(['**ios@air** is on it: it is the iOS app', 'ios did: The request, from carol:\ngo'])
})
