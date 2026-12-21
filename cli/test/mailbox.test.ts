import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { main } from '../src/cli.js'
import type { Io } from '../src/commands/command.js'
import type { Request } from '../src/dispatch.js'
import { MAX_HANDOFFS, Mailboxes, Mailroom, mailServer, type Health, type Mail, type Postman, type Room } from '../src/slack/mailbox.js'
import { Rejected } from '../src/channels/channel.js'
import { slackChannel } from '../src/channels/slack.js'
import { listAgents, readAgent, writeAgent } from '../src/state/agents.js'
import type { Message, ReplyBody } from '../src/protocol/types.js'
import type { processes, Runner } from '../src/worker/turn.js'
import { serve } from '../src/worker/worker.js'

let home: string
beforeEach(() => { home = realpathSync(mkdtempSync(join(tmpdir(), 'volo-mail-'))); process.env.VOLO_HOME = home })
afterEach(() => { delete process.env.VOLO_HOME; rmSync(home, { recursive: true, force: true }) })

const C1 = { channel: 'C1', thread: '100.5' }
// A request as Slack's way in hands it over, keeping what is said back.
function request(text: string, more: Partial<Request> = {}) {
  const said: string[] = []
  return { said, r: { text, from: 'alice', say: async (t: string) => { said.push(t) }, show: async () => {},
    before: async () => [{ from: 'bob', text: 'the build is red' }], ...more } satisfies Request }
}
// An agent has a mailbox once it has pulled from it.
const pulls = (boxes: Mailboxes, agent: string, about?: string) => boxes.pull(agent, 0, new AbortController().signal, about)
// A thread where the bot has posted pm's spec, keeping what the bot says there.
function thread() {
  const said: string[] = []
  return { said, room: { said: async () => [{ from: 'volo', text: '**pm**: the spec' }], say: async (_at, text) => { said.push(text) } } satisfies Room }
}

test('a request goes to the agent it starts with, the one its thread is with, or the only one, with what was said before it', async () => {
  const boxes = new Mailboxes(), room = new Mailroom(boxes, thread().room, () => {})
  const put = vi.spyOn(boxes, 'put')
  await pulls(boxes, 'api')
  const only = request('why is the build red?')
  await room.take(only.r, C1)
  expect(put.mock.calls[0][0]).toEqual({ agent: 'api', ...C1,
    text: 'What was said before this request, oldest first:\nbob: the build is red\n\nThe request, from alice:\nwhy is the build red?' })

  await pulls(boxes, 'web')
  const named = request('web: fix the headline')
  await room.take(named.r, { channel: 'C1', thread: '200.1' })
  expect(put.mock.calls[1][0]).toMatchObject({ agent: 'web', thread: '200.1',
    text: expect.stringMatching(/^You are web, one of a team of agents[\s\S]*\n- api\n- web \(you\)\n[\s\S]*from alice:\nfix the headline$/) })
  const later = request('and the footer', { overheard: true })
  await room.take(later.r, { channel: 'C1', thread: '200.1' })
  expect(put.mock.calls[2][0]).toMatchObject({ agent: 'web', text: expect.stringMatching(/and the footer$/) })
  expect([only.said, named.said, later.said]).toEqual([[], [], []])
})

test('a request no agent can be found for is answered with the agents there are, overheard or not', async () => {
  const boxes = new Mailboxes(), room = new Mailroom(boxes, thread().room, () => {})
  const put = vi.spyOn(boxes, 'put')
  const none = request('hello')
  await room.take(none.r, C1)
  expect(none.said).toEqual(['No agent has pulled from the bot yet: "volo claude --channel slack=<this bot\'s URL>" starts one that does.'])
  await pulls(boxes, 'api')
  await pulls(boxes, 'web')
  const unnamed = request('hello'), bare = request('api'), overheard = request('thanks', { overheard: true })
  await room.take(unnamed.r, C1)
  await room.take(bare.r, C1)
  await room.take(overheard.r, C1)
  expect([unnamed.said, bare.said, overheard.said]).toEqual(Array(3).fill(['Start with the name of the agent it is for: `api`, `web`.']))
  expect(put).not.toHaveBeenCalled()
})

test('what was overheard in a thread the bot is in goes to the agent it starts with, before the one the thread is with', async () => {
  const boxes = new Mailboxes(), room = new Mailroom(boxes, thread().room, () => {})
  const put = vi.spyOn(boxes, 'put')
  await pulls(boxes, 'api')
  await pulls(boxes, 'web')
  await room.take(request('web: plan the next step', { overheard: true }).r, C1)
  await room.take(request('@api check it', { overheard: true }).r, C1)
  await room.take(request('and the footer', { overheard: true }).r, C1)
  expect(put.mock.calls.map(([m]) => [m.agent, m.text.split('\n').at(-1)])).toEqual([['web', 'plan the next step'],
    ['api', 'check it'], ['api', 'and the footer']])
})

// The bot's HTTP side on a free port, with what it posts to Slack kept.
async function bot() {
  const boxes = new Mailboxes(), posted: string[] = [], logged: string[] = [], room = thread()
  const post: Postman = {
    pulled: async (m) => { posted.push(`pulled ${m.text}`) },
    stepped: async (m, line) => { posted.push(`step ${line}`) },
    replied: async (m, r) => { posted.push(`reply to ${m.text}: ${r.reply}`) },
  }
  const server = mailServer(new Mailroom(boxes, room.room, () => {}), post, (l) => logged.push(l)).listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const call = (method: string, path: string, body?: unknown) => fetch(`${url}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { boxes, posted, logged, said: room.said, url, call, close: () => server.close() }
}
const mail = (agent: string, text: string): Omit<Mail, 'id' | 'createdAt'> => ({ agent, ...C1, text })
const reply = (agent: string, id: string, text: string): ReplyBody & { agent: string; in_reply_to: string } =>
  ({ agent, in_reply_to: id, exitCode: 0, reply: text, stderr: '' })

test('an agent pulls its oldest mail without a reply under its name, again until it replies, and its reply is posted once', async () => {
  const b = await bot()
  try {
    expect((await b.call('GET', '/pull')).status).toBe(400)
    expect((await b.call('GET', '/pull?agent=api')).status).toBe(204)
    const first = b.boxes.put(mail('api', 'one')), second = b.boxes.put(mail('api', 'two'))
    b.boxes.put(mail('web', 'theirs'))
    expect(await (await b.call('GET', '/pull?agent=api')).json()).toEqual({ id: first.id, text: 'one', status: 'queued', createdAt: first.createdAt })
    expect(await (await b.call('GET', '/pull?agent=api')).json()).toMatchObject({ id: first.id })
    expect((await b.call('POST', '/reply', reply('web', first.id, 'not mine'))).status).toBe(404)
    expect((await b.call('POST', '/progress', { agent: 'api', in_reply_to: first.id, lines: ['→ Read', '→ Bash npm test'] })).status).toBe(204)
    expect((await b.call('POST', '/reply', reply('api', first.id, 'done'))).status).toBe(204)
    expect((await b.call('POST', '/reply', reply('api', first.id, 'done again'))).status).toBe(204)
    expect(await (await b.call('GET', '/pull?agent=api')).json()).toMatchObject({ id: second.id })
    expect(b.posted).toEqual(['pulled one', 'step → Bash npm test', 'reply to one: done', 'pulled two'])
    expect(b.boxes.agents()).toEqual(['api', 'web'])
  } finally { b.close() }
})

test('a reply hands the next part on, in the same thread, to each agent named at the start of one of its lines', async () => {
  const b = await bot()
  try {
    for (const [a, about] of [['pm', 'writes the spec'], ['backend', 'builds the API'], ['frontend', ''], ['qa', 'checks the work']]) {
      await b.call('GET', `/pull?agent=${a}&about=${encodeURIComponent(about)}`)
    }
    const asked = b.boxes.put(mail('pm', 'spec the due dates'))
    const spec = 'Spec: tasks get a due date.\n@backend: add `due` to POST /tasks\n@frontend show it, overdue in red\n' +
      'and ask @qa later\n@pm note to self\n@nobody hello'
    expect((await b.call('POST', '/reply', reply('pm', asked.id, spec))).status).toBe(204)
    await vi.waitFor(() => expect(b.boxes.handOffs(C1)).toBe(2))
    const [backend, frontend] = [await pulls(b.boxes, 'backend'), await pulls(b.boxes, 'frontend')]
    expect([backend?.by, frontend?.by, backend?.thread, frontend?.channel]).toEqual(['pm', 'pm', C1.thread, C1.channel])
    expect(backend?.text).toBe('You are backend, one of a team of agents working with people in a Slack thread, where your reply is posted. ' +
      'The agents:\n- backend (you): builds the API\n- frontend\n- pm: writes the spec\n- qa: checks the work\n' +
      'To hand the next part of the work to one of them, end your reply with a line that starts with @ and its name, then what you ask of it, ' +
      'as in "@qa check the signup flow": one line for each agent you hand to. When nobody on the team has a next step, say so and hand nothing on.\n\n' +
      `What was said before this request, oldest first:\nvolo: **pm**: the spec\npm: ${spec}\n\nThe request, from pm:\nadd \`due\` to POST /tasks`)
    expect(frontend?.text).toMatch(/from pm:\nshow it, overdue in red$/)
    expect(await pulls(b.boxes, 'qa')).toBeUndefined()

    const failed = b.boxes.put({ ...mail('qa', 'check it'), by: 'backend' })
    await b.call('POST', '/reply', { ...reply('qa', failed.id, '@backend fix it'), exitCode: 1 })
    expect(await pulls(b.boxes, 'backend')).toMatchObject({ id: backend?.id })
  } finally { b.close() }
})

test(`a thread stops handing on after ${MAX_HANDOFFS} hand-offs since a person asked, until one asks again`, async () => {
  const b = await bot()
  try {
    await b.call('GET', '/pull?agent=qa')
    await b.call('GET', '/pull?agent=dev')
    let last = b.boxes.put(mail('dev', 'build it'))
    for (let i = 0; i < MAX_HANDOFFS; i++) {
      const next = last.agent === 'dev' ? 'qa' : 'dev'
      await b.call('POST', '/reply', reply(last.agent, last.id, `@${next} go on`))
      last = await vi.waitFor(async () => (await pulls(b.boxes, next))!)
    }
    expect([b.boxes.handOffs(C1), b.said]).toEqual([MAX_HANDOFFS, []])
    await b.call('POST', '/reply', reply(last.agent, last.id, last.agent === 'dev' ? '@qa again' : '@dev again'))
    await vi.waitFor(() => expect(b.said).toHaveLength(1))
    expect(b.said).toEqual([`That is ${MAX_HANDOFFS} hand-offs since anyone here asked; say who goes on.`])
    b.boxes.put(mail('dev', 'one more go, from a person'))
    expect(b.boxes.handOffs(C1)).toBe(0)
  } finally { b.close() }
})

test('a pull waits for mail, and mail is kept across a restart of the bot until a day after it came', async () => {
  const b = await bot()
  try {
    const waiting = b.call('GET', '/pull?agent=api&wait=5')
    await new Promise((r) => setTimeout(r, 100))
    const m = b.boxes.put(mail('api', 'late'))
    expect(await (await waiting).json()).toMatchObject({ id: m.id })
    const restarted = new Mailboxes()
    expect([restarted.holder(C1), restarted.agents()]).toEqual(['api', ['api']])
    writeFileSync(join(home, 'slack', 'mail.json'), JSON.stringify([{ ...m, createdAt: Date.now() - 86_400_001 }]))
    const after = new Mailboxes()
    expect([after.holder(C1), after.agents()]).toEqual([undefined, []])
    expect(await after.pull('api', 0, new AbortController().signal)).toBeUndefined()
  } finally { b.close() }
})

test('the worker serves a mailbox: a turn stopped midway is run again after a restart, and answered once', async () => {
  const b = await bot()
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'volo-mail-cwd-')))
  try {
    const m = b.boxes.put(mail('api', 'fix it'))
    const state = { id: 'api-air', address: 'api@air', harness: 'claude' as const, started: false, links: {} }
    const run = (send: Runner['send'], signal: AbortSignal) => serve({ channels: [slackChannel(b.url, 'api')], state, cwd, signal,
      open: () => ({ send, close() {} }), log: () => {} })

    const first = new AbortController()
    let started!: () => void
    const running = new Promise<void>((r) => { started = r })
    const stopped = run(async () => { started(); return new Promise<undefined>((r) => first.signal.addEventListener('abort', () => r(undefined))) }, first.signal)
    await running
    first.abort()
    expect(await stopped).toBe('stopped')
    expect(b.posted).toEqual(['pulled fix it'])

    const second = new AbortController(), sent: string[] = []
    const served = run(async (msg) => { sent.push(msg.text); setTimeout(() => second.abort(), 50); return { exitCode: 0, reply: 'fixed', stderr: '' } }, second.signal)
    await vi.waitFor(() => expect(b.posted).toContain('reply to fix it: fixed'))
    second.abort()
    await served
    expect(sent).toEqual(['fix it'])
    expect(b.posted).toEqual(['pulled fix it', 'reply to fix it: fixed'])
    expect(b.boxes.find('api', m.id)?.replied).toBe(true)
  } finally {
    b.close()
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('a reply the bot has no mail for is rejected for good, so the worker does not retry it', async () => {
  const b = await bot()
  try {
    await expect(slackChannel(b.url, 'api').reply('nope', { exitCode: 0, reply: 'hi', stderr: '' })).rejects.toThrow(Rejected)
  } finally { b.close() }
})

test('volo slack takes a dispatcher or a mailbox port, not both', async () => {
  const err: string[] = []
  const io: Io = { stdout: () => {}, stderr: (s) => err.push(s), isTTY: false, env: { SLACK_APP_TOKEN: 'xapp-1', SLACK_BOT_TOKEN: 'xoxb-1' } }
  expect(await main(['slack', '--dispatcher', 'd@hub', '--mailbox', '8787'], io)).toBe(2)
  expect(err.join('')).toContain('or --mailbox <port>')
})

test('volo up --channel slack= keeps the bot\'s address for the agent, and serves only its mailbox, under the agent\'s name, asking nobody for permissions', async () => {
  const bin = realpathSync(mkdtempSync(join(tmpdir(), 'volo-mail-bin-')))
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 })
  const calls: Array<Parameters<typeof serve>[0]> = [], runners: Array<Parameters<typeof processes>[0]> = []
  const run = async (url: string) => {
    const err: string[] = [], out: string[] = []
    const io: Io = { stdout: (s) => out.push(s), stderr: (s) => err.push(s), isTTY: false, env: { PATH: bin },
      localServer: async () => { throw new Error('an agent on Slack alone needs no local server') },
      serve: async (o) => { calls.push(o); return 'stopped' },
      processes: (o) => { runners.push(o); return () => ({ send: async () => undefined, close() {} }) } }
    const code = await main(['up', 'claude', '--watch', '--name', 'api', '--machine', 'air', '--cwd', home, '--channel', `slack=${url}`], io)
    return { code, err: err.join(''), out: out.join('') }
  }
  try {
    expect(await run('bot.lan:8787')).toMatchObject({ code: 2, err: expect.stringContaining("--channel slack=<bot url> needs the bot's http or https URL, not bot.lan:8787") })
    expect(await run('http://bot.lan:8787')).toMatchObject({ code: 0,
      out: expect.stringContaining('channel: slack=http://bot.lan:8787\nClaude Code is refused what its settings do not allow: none of its channels shows its prompts.\n') })
    expect(calls.map((c) => c.channels.map((l) => l.name))).toEqual([['slack']])
    expect(runners.map((o) => [o.adapter.harness, o.adapter.ask])).toEqual([['claude', undefined]])
    expect(readAgent('api-air')).toMatchObject({ address: 'api@air', cwd: home, channels: ['slack=http://bot.lan:8787'], links: {} })
  } finally { rmSync(bin, { recursive: true, force: true }) }
})

test('volo <harness> --channel serves its channels in the foreground: named after its --agent, which says what it does', async () => {
  const bin = realpathSync(mkdtempSync(join(tmpdir(), 'volo-mail-bin-'))), repo = join(home, 'tasks')
  for (const h of ['claude', 'codex', 'pi']) writeFileSync(join(bin, h), '#!/bin/sh\n', { mode: 0o755 })
  mkdirSync(join(repo, '.claude', 'agents'), { recursive: true })
  writeFileSync(join(repo, '.claude', 'agents', 'qa.md'), '---\nname: qa\ndescription: "checks the work against the spec"\ntools: Read\n---\nYou are qa.\n')
  writeFileSync(join(repo, '.claude', 'agents', 'pm.md'), '---\nname: pm\ndescription: writes the spec\n---\n')
  vi.spyOn(process, 'cwd').mockReturnValue(repo)
  const runners: Array<Parameters<typeof processes>[0]> = []
  const run = async (argv: string[]) => {
    const err: string[] = [], out: string[] = []
    const io: Io = { stdout: (s) => out.push(s), stderr: (s) => err.push(s), isTTY: false, env: { PATH: bin }, hostname: () => 'kvm1',
      localServer: async () => { throw new Error('an agent on Slack alone needs no local server') },
      serve: async () => 'stopped', processes: (o) => { runners.push(o); return () => ({ send: async () => undefined, close() {} }) } }
    return { code: await main(argv, io), err: err.join(''), out: out.join('') }
  }
  try {
    const { code, out } = await run(['claude', '--agent', 'qa', '--permission-mode', 'acceptEdits', '--channel', 'slack=http://bot:8787'])
    expect(code).toBe(0)
    expect(readAgent('qa-kvm1')).toMatchObject({ cwd: repo, channels: ['slack=http://bot:8787'] })
    expect(out).toContain('about:  checks the work against the spec   (from .claude/agents/qa.md; --about says it in your words)')
    expect(await run(['--channel=slack=http://bot:8787', 'claude', '--agent=pm', '--about', 'plans the work', '--new'])).toMatchObject({ code: 0 })
    expect(readAgent('pm-kvm1')?.about).toBe('plans the work')
    expect(await run(['codex'])).toMatchObject({ code: 1, err: expect.stringContaining('add --channel <name>[=<value>]') })
    expect(await run(['codex', '--channel', 'slack=http://bot:8787', '--model', 'o9'])).toMatchObject({ code: 0 })
    expect(listAgents().find((a) => a.harness === 'codex')).toMatchObject({ cwd: repo, channels: ['slack=http://bot:8787'] })
    expect(runners.map((o) => [o.adapter.harness, o.options])).toEqual([['claude', ['--agent', 'qa', '--permission-mode', 'acceptEdits']],
      ['claude', ['--agent=pm']], ['codex', ['--model', 'o9']]])
  } finally {
    vi.restoreAllMocks()
    rmSync(bin, { recursive: true, force: true })
  }
})

test('the bot tells an agent at work from one stuck or gone, in /agents and to "@volo agents"', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const b = await bot()
  try {
    const health = async () => await (await b.call('GET', '/agents')).json() as Health[]
    await b.call('GET', '/pull?agent=qa&about=checks%20it&wait=0')
    expect(await health()).toEqual([{ agent: 'qa', about: 'checks it', online: true, lastSeen: Date.now(), queued: 0, replied: 0, failed: 0 }])
    const m = b.boxes.put({ agent: 'qa', ...C1, text: 'check the signup' })
    b.boxes.put({ agent: 'qa', channel: 'C1', thread: '300.1', text: 'and the login' })
    const { id } = await (await b.call('GET', '/pull?agent=qa&wait=0')).json() as Message
    expect(id).toBe(m.id)
    vi.advanceTimersByTime(240_000)
    await b.call('POST', '/progress', { agent: 'qa', in_reply_to: id, lines: ['running the tests'] })
    vi.advanceTimersByTime(20_000)
    expect(await health()).toMatchObject([{ online: true, queued: 1, working: { ...C1, since: m.createdAt, lastStep: Date.now() - 20_000 } }])
    const said = request('agents')
    await new Mailroom(b.boxes, thread().room, () => {}).take(said.r, C1)
    expect(said.said).toEqual(['`qa` working 4m, last step 20s ago · checks it'])
    await b.call('POST', '/reply', { agent: 'qa', in_reply_to: id, reply: '', stderr: 'boom', exitCode: 1, model: 'sonnet' })
    vi.advanceTimersByTime(120_000)
    expect(await health()).toMatchObject([{ online: false, lastSeen: Date.now() - 120_000, queued: 1, replied: 1, failed: 1, model: 'sonnet' }])
    expect((await health())[0].working).toBeUndefined()
  } finally {
    b.close()
    vi.useRealTimers()
  }
})

test('volo rm forgets an agent on Slack alone here, asking no server', async () => {
  writeAgent({ id: 'qa-kvm1', address: 'qa@kvm1', harness: 'claude', started: true, cwd: home, links: {}, channels: ['slack=http://bot:8787'] })
  const out: string[] = []
  const io: Io = { stdout: (s) => out.push(s), stderr: () => {}, isTTY: false, env: {},
    localServer: async () => { throw new Error('an agent on Slack alone is on no server') } }
  expect(await main(['rm', 'qa@kvm1'], io)).toBe(0)
  expect(out.join('')).toBe('Removed qa@kvm1\n')
  expect(readAgent('qa-kvm1')).toBeUndefined()
})
