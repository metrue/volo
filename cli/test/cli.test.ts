import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { main, settle } from '../src/cli.js'
import type { Io } from '../src/commands/command.js'
import { readAgent, readOutbox, writeAgent, writeOutbox } from '../src/state/agents.js'
import { logins, writeLogins } from '../src/state/login.js'
import { ServerError, type Upload } from '../src/servers/client.js'
import { MAX_FILE_BYTES, MAX_FILES } from '../src/protocol/limits.js'
import { NOT_RUNNING, registerWorker } from '../src/servers/local.js'
import type { AgentStatus, Message, Post, RoomState } from '../src/protocol/types.js'

const OWNER = 'OWNER-SECRET'
let home: string
const made: string[] = []
const tmp = (p: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), p))); made.push(d); return d }
beforeEach(() => { home = tmp('volo-c-'); process.env.VOLO_HOME = home })
afterEach(() => { delete process.env.VOLO_HOME; for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }) })
const login = () => writeLogins([{ relay: 'https://server.test', ownerToken: OWNER }])
const AGENT = 'AGENT-SECRET'
const saveAgent = () => writeAgent({ id: 'rev-air', address: 'rev@air', harness: 'claude', started: false, links: { 'server.test': { relay: 'https://server.test', agentToken: AGENT } } })

const crew = (o: Partial<RoomState> = {}): RoomState =>
  ({ name: 'crew', agents: [{ id: 'rev-air', address: 'rev@air' }, { id: 'api-air', address: 'api@air' }], turns: 3, limit: 100, quiet: true, ...o })
const LOCAL = { url: 'http://localhost:8787', ownerToken: 'LOCAL-OWNER' }
const status = (id: string, online: boolean, queued: number, o: Partial<AgentStatus> = {}): AgentStatus =>
  ({ id, address: id.replace('-', '@'), harness: 'claude', online, lastSeen: null, queued, ...o })
type Setup = { env?: NodeJS.ProcessEnv; isTTY?: boolean; secret?: string; messages?: Message[]; sendError?: Error; listError?: Error
  local?: { url: string; ownerToken: string }; lists?: Record<string, AgentStatus[]>; sendErrorOn?: Record<string, Error>
  removeErrorOn?: Record<string, Error>; listErrorOn?: Record<string, Error>; rotateErrorOn?: Record<string, Error>
  oldServers?: string[]; polls?: Array<{ pending: true; interval?: number } | { token: string; login: string } | Error>
  logoutError?: Error; rooms?: Record<string, RoomState[]>; changeError?: Error; feed?: Array<{ posts: Post[]; state: RoomState }> }
function setup(opts: Setup = {}) {
  const out: string[] = []
  const err: string[] = []
  const calls: unknown[][] = []
  const polls = [...(opts.messages ?? [])]
  let issued = 0
  const logins = [...(opts.polls ?? [])], opened: string[] = [], slept: number[] = []
  let starts = 0
  const clientFor = (url: string) => ({
    async list(o: string) {
      calls.push(['list', o])
      const listError = opts.listErrorOn?.[url] ?? opts.listError
      if (listError) throw listError
      return opts.lists?.[url] ?? [
        { id: 'rev-air', address: 'rev@air', harness: 'claude', online: true, lastSeen: 1_700_000_000_000, queued: 2 },
        { id: 'old-box', address: 'old@box', harness: 'pi', online: false, lastSeen: null, queued: 0 }]
    },
    async send(o: string, id: string, text: string, wait: number, files: Upload[] = []) {
      calls.push(['send', o, id, text, wait, ...files.length ? [files.map((f) => [f.name, f.blob.size])] : []])
      const e = opts.sendErrorOn?.[url] ?? opts.sendError
      if (e) throw e
      return polls.shift()!
    },
    async getMessage(o: string, id: string, mid: string, wait: number) { calls.push(['getMessage', o, id, mid, wait]); return polls.shift()! },
    async rotate(o: string, id: string) {
      calls.push(['rotate', o, id])
      if (opts.rotateErrorOn?.[url]) throw opts.rotateErrorOn[url]
      return { url: `${url}/a/rev-air/NEW` }
    },
    async chat(o: string) {
      calls.push(['chat', url, o])
      if (opts.oldServers?.includes(url)) throw new ServerError(404, 'not found')
      return { url: `${url}/signin/CODE${++issued}` }
    },
    async startLogin() {
      return { deviceCode: 'DEV', userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device', interval: 5 }
    },
    async pollLogin(code: string) {
      calls.push(['pollLogin', url, code])
      const next = logins.shift()!
      if (next instanceof Error) throw next
      return next
    },
    async logout(o: string) {
      calls.push(['logout', o])
      if (opts.logoutError) throw opts.logoutError
    },
    async rooms() {
      if (opts.oldServers?.includes(url)) throw new ServerError(404, 'not found')
      return opts.rooms?.[url] ?? []
    },
    async changeRoom(o: string, name: string, change: object) {
      calls.push(['changeRoom', url, name, change])
      if (opts.changeError) throw opts.changeError
      return crew({ name })
    },
    async closeRoom(o: string, name: string) { calls.push(['closeRoom', url, name]) },
    async post(o: string, name: string, text: string) { calls.push(['post', url, name, text]); return { seq: 7, from: 'captain', text, at: 1 } },
    async posts(o: string, name: string, since: number) { calls.push(['posts', name, since]); return opts.feed!.shift()! },
    async remove(o: string, id: string) {
      calls.push(['remove', o, id])
      if (opts.removeErrorOn?.[url]) throw opts.removeErrorOn[url]
    },
  })
  const io: Io = {
    stdout: (s) => out.push(s), stderr: (s) => err.push(s), isTTY: opts.isTTY ?? false,
    promptSecret: async () => opts.secret ?? '',
    env: opts.env ?? {}, makeClient: (url) => { calls.push(['makeClient', url]); return clientFor(url) as never },
    localServer: async ({ start }) => { if (start) starts++; return opts.local ?? { problem: NOT_RUNNING } },
    openUrl: (url) => { opened.push(url) }, sleep: async (ms) => { slept.push(ms) },
  }
  return { io, calls, opened, slept, starts: () => starts, text: () => out.join('') + err.join(''), out: () => out.join(''), err: () => err.join('') }
}
const msg = (status: Message['status'], extra: Partial<Message> = {}): Message => ({ id: 'm1', text: 'hi', status, createdAt: 1, ...extra })

test('login verifies the token from the environment and saves the config', async () => {
  const s = setup({ env: { VOLO_OWNER_TOKEN: 'TOK' } })
  expect(await main(['login', '--host', 'https://server.test'], s.io)).toBe(0)
  expect(s.calls).toContainEqual(['list', 'TOK'])
  expect(logins()[0]).toEqual({ relay: 'https://server.test', ownerToken: 'TOK' })
  expect(s.text()).not.toContain('TOK')
})

test('login uses the hidden prompt on a TTY', async () => {
  const s = setup({ isTTY: true, secret: 'TYPED' })
  expect(await main(['login', '--host', 'https://server.test'], s.io)).toBe(0)
  expect(logins()[0]?.ownerToken).toBe('TYPED')
  expect(s.text()).not.toContain('TYPED')
})

const stateFor = (id: string) =>
  writeAgent({ id, address: id.replace('-', '@'), harness: 'claude', started: false, links: { local: { relay: 'http://localhost:8787', agentToken: AGENT } } })

test('login asks to restart the agents running here', async () => {
  stateFor('rev-air'); stateFor('cx-air'); stateFor('old-box')
  const running = [status('rev-air', true, 0), status('cx-air', true, 0)]
  const s = setup({ env: { VOLO_OWNER_TOKEN: OWNER }, local: LOCAL, lists: { [LOCAL.url]: [...running, status('old-box', false, 0)] } })
  expect(await main(['login', '--host', 'https://server.test'], s.io)).toBe(0)
  expect(s.out()).toBe('Logged in to https://server.test\nRestart cx@air, rev@air to give them an address on https://server.test too.\n')
  expect(s.err()).toBe('')
  expect(s.text()).not.toContain(OWNER)
  expect(s.text()).not.toContain(AGENT)
})

test.each([['agents, none of them running,', () => { stateFor('rev-air'); stateFor('cx-air') }],
  ['no agents', () => {}]])(
  'login says nothing more with %s', async (_name, arrange) => {
    arrange()
    const s = setup({ env: { VOLO_OWNER_TOKEN: OWNER } })
    expect(await main(['login', '--host', 'https://server.test'], s.io)).toBe(0)
    expect(s.out()).toBe('Logged in to https://server.test\n')
    expect(s.err()).toBe('')
  })

test('login without a TTY and without VOLO_OWNER_TOKEN fails clearly', async () => {
  const s = setup()
  expect(await main(['login', '--host', 'https://server.test'], s.io)).toBe(1)
  expect(s.err()).toContain('VOLO_OWNER_TOKEN')
  expect(logins()[0]).toBeUndefined()
})

test('login with a rejected token does not save it', async () => {
  const s = setup({ env: { VOLO_OWNER_TOKEN: 'BAD' }, listError: new ServerError(401, 'unauthorized') })
  expect(await main(['login', '--host', 'https://server.test'], s.io)).toBe(1)
  expect(s.err()).toContain('401')
  expect(s.text()).not.toContain('BAD')
  expect(logins()[0]).toBeUndefined()
})

test('login with a server url but no --host points at --host, exit 2', async () => {
  const s = setup({ env: { VOLO_OWNER_TOKEN: 'TOK' } })
  expect(await main(['login', 'https://server.test'], s.io)).toBe(2)
  expect(s.err()).toContain('volo login --host https://server.test')
  expect(logins()[0]).toBeUndefined()
})

test('login signs in to volo cloud with GitHub, waiting until the code is approved', async () => {
  const s = setup({ isTTY: true, polls: [{ pending: true }, { pending: true, interval: 10 }, { token: 'acct.CRED', login: 'octo' }] })
  expect(await main(['login'], s.io)).toBe(0)
  expect(s.out()).toContain('To sign in with GitHub, open https://github.com/login/device and enter ABCD-1234\n')
  expect(s.opened).toEqual(['https://github.com/login/device'])
  expect(s.slept).toEqual([5000, 5000, 10000])
  expect(s.out()).toContain('Logged in to volo cloud (my.volo.science) as octo\n')
  expect(s.out()).toContain('whoever runs it can read them')
  expect(logins()[0]).toEqual({ relay: 'https://my.volo.science', ownerToken: 'acct.CRED' })
  expect(s.calls.filter((c) => c[0] === 'pollLogin')).toEqual(Array(3).fill(['pollLogin', 'https://my.volo.science', 'DEV']))
  expect(s.text()).not.toContain('acct.CRED')
})

test('login says what the server refused, such as the waitlist, and saves nothing', async () => {
  const s = setup({ polls: [new ServerError(403, 'volo is full for now. You are number 3 on the waitlist; sign in again later.')] })
  expect(await main(['login'], s.io)).toBe(1)
  expect(s.err()).toContain('number 3 on the waitlist')
  expect(s.opened).toEqual([])
  expect(logins()[0]).toBeUndefined()
})

test('login stops when the server says the code expired', async () => {
  const s = setup({ polls: [{ pending: true }, new ServerError(400, 'the code expired; run "volo login" again')] })
  expect(await main(['login'], s.io)).toBe(1)
  expect(s.err()).toBe('the code expired; run "volo login" again\n')
})

test('--version prints the package version', async () => {
  const s = setup({})
  expect(await main(['--version'], s.io)).toBe(0)
  expect(s.out()).toMatch(/^\d+\.\d+\.\d+\S*\n$/)
})

test('update outside an install.sh or global npm install says to update it the way it was installed, exit 1', async () => {
  const s = setup({})
  expect(await main(['update'], s.io)).toBe(1)
  expect(s.err()).toBe('This volo was not installed by install.sh or "npm install -g"; update it the way it was installed.\n')
})

const HOUR = 3_600_000

test('ls merges both servers into one row per agent, with its model, its uptime and its inbox', async () => {
  login()
  const s = setup({ local: LOCAL, lists: {
    [LOCAL.url]: [status('rev-air', true, 1, { startedAt: Date.now() - 26 * HOUR, model: 'claude-opus-5-5' }), status('loc-air', true, 0, { startedAt: Date.now() - 90_000 })],
    'https://server.test': [status('rev-air', false, 2, { startedAt: Date.now() - 26 * HOUR, model: 'claude-sonnet-5-5' }), status('far-box', true, 0)] } })
  expect(await main(['ls'], s.io)).toBe(0)
  const lines = s.out().trim().split('\n')
  expect(lines[0]).toMatch(/^NAME\s+HARNESS\s+MODEL\s+STATUS\s+UP\s+INBOX$/)
  expect(lines.slice(1)).toHaveLength(3)
  expect(lines.slice(1)).toEqual(expect.arrayContaining([
    expect.stringMatching(/^rev@air\s+claude\s+claude-opus-5-5\s+local online, server.test offline\s+1d 2h\s+3$/),
    expect.stringMatching(/^loc@air\s+claude\s+online\s+1m\s+0$/),
    expect.stringMatching(/^far@box\s+claude\s+online\s+0$/)]))
  expect(s.err()).toBe('')
})

test('ls with only the remote login lists the remote agents, and says nothing of the local server no agent here needs', async () => {
  login()
  const s = setup()
  expect(await main(['ls'], s.io)).toBe(0)
  const lines = s.out().trim().split('\n')
  expect(lines).toHaveLength(3)
  expect(lines[1]).toMatch(/^rev@air\s+claude\s+online\s+2$/)
  expect(lines[2]).toMatch(/^old@box\s+pi\s+offline\s+0$/)
  expect(s.err()).toBe('')
})

const saveBoth = () => writeAgent({ id: 'rev-air', address: 'rev@air', harness: 'claude', started: true,
  links: { local: { relay: LOCAL.url, agentToken: AGENT }, 'server.test': { relay: 'https://server.test', agentToken: AGENT } } })
const saveLocal = () => writeAgent({ id: 'loc-air', address: 'loc@air', harness: 'claude', started: true,
  cwd: '/work/blog', links: { local: { relay: LOCAL.url, agentToken: AGENT } } })

test('ls lists the agents saved here as stopped while they do not run, with or without the local server', async () => {
  saveLocal()
  const off = setup()
  expect(await main(['ls'], off.io)).toBe(0)
  expect(off.out()).toMatch(/\nloc@air\s+claude\s+stopped\n$/)
  expect(off.err()).toBe('')
  const on = setup({ local: LOCAL, lists: { [LOCAL.url]: [status('loc-air', false, 1)] } })
  expect(await main(['ls'], on.io)).toBe(0)
  expect(on.out()).toMatch(/\nloc@air\s+claude\s+stopped\s+1\n$/)
})

test('ls -l and ls <address> show each agent\'s details: what it is for, model, folder, where it works, status, and its state and chat link on each server', async () => {
  login()
  const lists = { [LOCAL.url]: [status('rev-air', true, 2, { cwd: '/work/rev', startedAt: Date.now() - 3 * HOUR - 5 * 60_000, model: 'claude-opus-5-5',
    workdir: '/work/rev/.claude/worktrees/ux', sandbox: 'shell commands', about: 'The Mile iOS app' })],
    'https://server.test': [status('rev-air', false, 0, { lastSeen: Date.UTC(2026, 11, 9, 10, 0) }), status('far-box', true, 0)] }
  const one = setup({ local: LOCAL, lists })
  expect(await main(['ls', 'rev@air'], one.io)).toBe(0)
  expect(one.out()).toBe('rev@air\n  about:       The Mile iOS app\n  harness:     claude\n  model:       claude-opus-5-5\n  folder:      /work/rev\n' +
    '  works in:    /work/rev/.claude/worktrees/ux\n  sandbox:     shell commands\n' +
    '  status:      local online, server.test offline, up 3h 5m, 2 in inbox\n' +
    `  local:       ${'online'.padEnd(34)}  ${LOCAL.url}/#rev-air\n` +
    `  server.test: offline since 2026-12-09 10:00 UTC  https://server.test/#rev-air\n`)
  const all = setup({ local: LOCAL, lists })
  expect(await main(['ls', '-l'], all.io)).toBe(0)
  expect(all.out()).toBe(`${one.out()}\nfar@box\n  harness:     claude\n  status:      online, 0 in inbox\n  server.test: online  https://server.test/#far-box\n`)
})

test('ls --json prints each agent, and ls <address> --json that one, with its state and chat link on each server', async () => {
  login()
  const startedAt = Date.now() - HOUR
  const lists = { [LOCAL.url]: [status('rev-air', true, 2, { cwd: '/work/rev', startedAt, model: 'claude-opus-5-5' })],
    'https://server.test': [status('rev-air', false, 0, { lastSeen: Date.UTC(2026, 11, 9, 10, 0) }), status('far-box', true, 0)] }
  const rev = { address: 'rev@air', harness: 'claude', live: false, model: 'claude-opus-5-5', folder: '/work/rev', status: 'local online, server.test offline',
    startedAt: new Date(startedAt).toISOString(), inbox: 2, links: [{ link: 'local', state: 'online', chat: `${LOCAL.url}/#rev-air` },
      { link: 'server.test', state: 'offline', chat: 'https://server.test/#rev-air', lastSeen: '2026-12-09T10:00:00.000Z' }] }
  const all = setup({ local: LOCAL, lists })
  expect(await main(['ls', '--json'], all.io)).toBe(0)
  expect(JSON.parse(all.out())).toEqual(expect.arrayContaining([rev, { address: 'far@box', harness: 'claude', live: false, status: 'online',
    inbox: 0, links: [{ link: 'server.test', state: 'online', chat: 'https://server.test/#far-box' }] }]))
  const one = setup({ local: LOCAL, lists })
  expect(await main(['ls', 'rev@air', '--json'], one.io)).toBe(0)
  expect(JSON.parse(one.out())).toEqual(rev)
  const none = setup({ lists: { 'https://server.test': [] } })
  expect(await main(['ls', '--json'], none.io)).toBe(0)
  expect(none.out()).toBe('[]\n')
})

test('ls marks a terminal session: held with its note while it takes no message, closed once it ends', async () => {
  const note = 'a turn typed in the terminal is running'
  const lists = { [LOCAL.url]: [status('ses-air', false, 1, { live: true, note }), status('old-air', false, 0, { live: true })] }
  const s = setup({ local: LOCAL, lists })
  expect(await main(['ls'], s.io)).toBe(0)
  expect(s.out().trim().split('\n').slice(1)).toEqual([expect.stringMatching(/^ses@air\s+claude \(terminal\)\s+held\s+1$/),
    expect.stringMatching(/^old@air\s+claude \(terminal\)\s+closed\s+0$/)])
  const one = setup({ local: LOCAL, lists })
  expect(await main(['ls', 'ses@air'], one.io)).toBe(0)
  expect(one.out()).toContain(`  status:   held, 1 in inbox\n  note:     ${note}\n`)
})

test('ls marks an agent unknown, not offline, on a server this machine is no longer logged in to', async () => {
  saveBoth()
  const s = setup({ local: LOCAL, lists: { [LOCAL.url]: [status('rev-air', true, 0)] } })
  expect(await main(['ls'], s.io)).toBe(0)
  expect(s.out().trim().split('\n')[1]).toMatch(/^rev@air\s+claude\s+local online, server.test unknown\s+0$/)
})

test('ls <address> refuses an agent none of the servers knows', async () => {
  login()
  const s = setup()
  expect(await main(['ls', 'ghost@laptop'], s.io)).toBe(1)
  expect(s.err()).toBe('ghost@laptop is not one of your agents; "volo ls" lists them.\n')
  expect(await main(['ls', 'a@b', 'c@d'], setup().io)).toBe(2)
})

test('ls says the local server does not answer while a worker runs here', async () => {
  login(); registerWorker()
  const s = setup()
  expect(await main(['ls'], s.io)).toBe(0)
  expect(s.err()).toBe('The local server does not answer; run "volo doctor".\n')
})

test('ls with a login and no agents anywhere says how to start one', async () => {
  login()
  const s = setup({ lists: { 'https://server.test': [] } })
  expect(await main(['ls'], s.io)).toBe(0)
  expect(s.out()).toBe('No agents yet; start one with "volo up <claude|codex|pi|cursor>".\n')
})

test('send to an agent saved here that no server knows says it is stopped, and where to start it', async () => {
  saveLocal()
  const alone = setup()
  expect(await main(['send', 'loc@air', 'hi'], alone.io)).toBe(1)
  expect(alone.err()).toBe('loc@air is stopped. Start it with "volo up" in /work/blog.\n')
  login()
  const remote = setup({ sendError: new ServerError(404, 'not found') })
  expect(await main(['send', 'loc@air', 'hi'], remote.io)).toBe(1)
  expect(remote.err()).toBe('loc@air is stopped. Start it with "volo up" in /work/blog.\n')
})

test.each([['rm'], ['rotate'], ['ls']])('%s starts the local server for an agent saved here with a local address, and only then', async (command) => {
  saveLocal()
  const local = setup({ local: LOCAL, lists: { [LOCAL.url]: [status('loc-air', false, 0)] } })
  await main([command, 'loc@air'], local.io)
  expect(local.starts()).toBe(1)
  login(); saveAgent()
  const remote = setup()
  await main([command, 'rev@air'], remote.io)
  expect(remote.starts()).toBe(0)
})

test('send waits for the reply, polling until done, and prints it', async () => {
  login()
  const s = setup({ messages: [msg('queued'), msg('running'), msg('done', { reply: 'the answer' })] })
  expect(await main(['send', 'Rev@Air', 'what', 'is', 'up'], s.io)).toBe(0)
  expect(s.calls).toContainEqual(['send', OWNER, 'rev-air', 'what is up', 60])
  expect(s.calls.filter((c) => c[0] === 'getMessage')).toEqual([
    ['getMessage', OWNER, 'rev-air', 'm1', 60], ['getMessage', OWNER, 'rev-air', 'm1', 60]])
  expect(s.out()).toContain('the answer')
})

test('send --file sends the files with the message, or alone', async () => {
  login()
  const dir = tmp('volo-f-')
  writeFileSync(join(dir, 'Shot.PNG'), 'abc'); writeFileSync(join(dir, 'data.bin'), 'z')
  const s = setup({ messages: [msg('done', { reply: 'seen' }), msg('done', { reply: 'got it' })] })
  expect(await main(['send', 'rev@air', 'look', '--file', join(dir, 'Shot.PNG'), '--file', join(dir, 'data.bin')], s.io)).toBe(0)
  expect(await main(['send', 'rev@air', '--file', join(dir, 'data.bin')], s.io)).toBe(0)
  expect(s.calls.filter((c) => c[0] === 'send')).toEqual([
    ['send', OWNER, 'rev-air', 'look', 60, [['Shot.PNG', 3], ['data.bin', 1]]],
    ['send', OWNER, 'rev-air', '', 60, [['data.bin', 1]]]])
})

test('send refuses too many files, a file over 10 MB, and a file or folder it cannot read, before sending', async () => {
  login()
  const dir = tmp('volo-f-'), big = join(dir, 'big.bin'), small = join(dir, 'a.txt')
  writeFileSync(small, 'a'); writeFileSync(big, ''); truncateSync(big, MAX_FILE_BYTES + 1)
  for (const [files, error] of [[Array(MAX_FILES + 1).fill(small), 'A message takes at most 5 files.'],
    [[big], `${big} is over 10 MB, the most a file can be.`], [[join(dir, 'none')], `Cannot read ${join(dir, 'none')}.`], [[dir], `Cannot read ${dir}.`]] as const) {
    const s = setup()
    expect(await main(['send', 'rev@air', 'hi', ...files.flatMap((f) => ['--file', f])], s.io)).toBe(1)
    expect(s.err()).toBe(`${error}\n`)
    expect(s.calls).toHaveLength(0)
  }
})

test('send exits 1 and prints the error when the message failed', async () => {
  login()
  const s = setup({ messages: [msg('failed', { error: 'agent crashed' })] })
  expect(await main(['send', 'rev@air', 'hi'], s.io)).toBe(1)
  expect(s.err()).toContain('agent crashed')
})

test('send --no-wait prints the message id without polling', async () => {
  login()
  const s = setup({ messages: [msg('queued')] })
  expect(await main(['send', 'rev@air', 'hi', '--no-wait'], s.io)).toBe(0)
  expect(s.out()).toContain('m1')
  expect(s.calls).toContainEqual(['send', OWNER, 'rev-air', 'hi', 0])
  expect(s.calls.some((c) => c[0] === 'getMessage')).toBe(false)
})

test('send --json prints the message with its reply or its error', async () => {
  login()
  const done = setup({ messages: [msg('queued'), msg('done', { reply: 'the answer' })] })
  expect(await main(['send', 'rev@air', 'hi', '--json'], done.io)).toBe(0)
  expect(JSON.parse(done.out())).toEqual({ id: 'm1', status: 'done', reply: 'the answer' })
  const failed = setup({ messages: [msg('failed', { error: 'agent crashed' })] })
  expect(await main(['send', 'rev@air', 'hi', '--json'], failed.io)).toBe(1)
  expect(JSON.parse(failed.out())).toEqual({ id: 'm1', status: 'failed', error: 'agent crashed' })
  const quick = setup({ messages: [msg('queued')] })
  expect(await main(['send', 'rev@air', 'hi', '--no-wait', '--json'], quick.io)).toBe(0)
  expect(JSON.parse(quick.out())).toEqual({ id: 'm1', status: 'queued' })
})

test('send to an unknown agent prints a one-line server error and exits 1', async () => {
  login()
  const s = setup({ sendError: new ServerError(404, 'unknown agent') })
  expect(await main(['send', 'nope@air', 'hi'], s.io)).toBe(1)
  expect(s.err()).toBe('server 404: unknown agent\n')
})

test('send goes through the local server when the worker is there, else the remote one', async () => {
  login()
  const s = setup({ local: LOCAL, messages: [msg('done', { reply: 'local answer' })] })
  expect(await main(['send', 'rev@air', 'hi'], s.io)).toBe(0)
  expect(s.calls.filter((c) => c[0] === 'send')).toEqual([['send', 'LOCAL-OWNER', 'rev-air', 'hi', 60]])
  expect(s.out()).toBe('local answer\n')
  const r = setup({ local: LOCAL, sendErrorOn: { [LOCAL.url]: new ServerError(404, 'not found') },
    messages: [msg('queued'), msg('done', { reply: 'remote answer' })] })
  expect(await main(['send', 'rev@air', 'hi'], r.io)).toBe(0)
  expect(r.calls.filter((c) => c[0] === 'send').map((c) => c[1])).toEqual(['LOCAL-OWNER', OWNER])
  expect(r.calls.filter((c) => c[0] === 'getMessage').map((c) => c[1])).toEqual([OWNER])
  expect(r.out()).toBe('remote answer\n')
})

test('rotate prints a new url for each address', async () => {
  login()
  const s = setup({ local: LOCAL })
  expect(await main(['rotate', 'rev@air'], s.io)).toBe(0)
  expect(s.out()).toBe('local:       http://localhost:8787/a/rev-air/NEW\nserver.test: https://server.test/a/rev-air/NEW\n')
})

test('rm removes the worker from both servers and this machine; a 404 on one is fine', async () => {
  login(); saveAgent()
  const s = setup({ local: LOCAL, removeErrorOn: { 'https://server.test': new ServerError(404, 'not found') } })
  expect(await main(['rm', 'rev@air'], s.io)).toBe(0)
  expect(s.calls.filter((c) => c[0] === 'remove')).toEqual([['remove', 'LOCAL-OWNER', 'rev-air'], ['remove', OWNER, 'rev-air']])
  expect(readAgent('rev-air')).toBeUndefined()
})

test('rm takes a running agent offline before it removes it', async () => {
  login(); saveAgent()
  const running = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  mkdirSync(join(home, 'relay', 'workers'), { recursive: true })
  writeFileSync(join(home, 'relay', 'workers', String(running.pid)), JSON.stringify({ version: '1.0.0', id: 'rev-air', argv: ['claude'], cwd: home }))
  const stopped = new Promise((r) => running.once('exit', r))
  const s = setup({ local: LOCAL })
  s.io.sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  expect(await main(['rm', 'rev@air'], s.io)).toBe(0)
  await stopped
  expect(readAgent('rev-air')).toBeUndefined()
})

test('rotate prints the new URL and saves nothing', async () => {
  login(); saveAgent()
  const before = readFileSync(join(home, 'agents', 'rev-air.json'), 'utf8')
  const s = setup()
  expect(await main(['rotate', 'rev@air'], s.io)).toBe(0)
  expect(s.out()).toBe('server.test: https://server.test/a/rev-air/NEW\n')
  expect(readFileSync(join(home, 'agents', 'rev-air.json'), 'utf8')).toBe(before)
})

test('rotate without local state prints the URL and saves nothing', async () => {
  login()
  const s = setup()
  expect(await main(['rotate', 'rev@air'], s.io)).toBe(0)
  expect(s.out()).toContain('https://server.test/a/rev-air/NEW')
  expect(readAgent('rev-air')).toBeUndefined()
})

test.each(['url', 'self-host'])('there is no %s command', async (name) => {
  login(); saveAgent()
  const s = setup()
  expect(await main([name, 'rev@air'], s.io)).toBe(2)
  expect(s.err()).toMatch(/usage/i)
  expect(s.err()).not.toMatch(new RegExp(`^\\s+${name} `, 'm'))
})

test('logout deletes the saved owner token and keeps the agents', async () => {
  login(); saveAgent()
  const s = setup()
  expect(await main(['logout'], s.io)).toBe(0)
  expect(s.out()).toBe('Logged out of https://server.test. Workers keep their addresses; registering new addresses there, ' +
    'rotate and rm need "volo login --host https://server.test" again.\n')
  expect(logins()[0]).toBeUndefined()
  expect(readAgent('rev-air')?.links['server.test']?.agentToken).toBe(AGENT)
  expect(s.calls).toContainEqual(['logout', OWNER])
})

test.each([[new ServerError(404, 'not found')], [new ServerError(401, 'unauthorized')]])(
  'logout from a server without accounts, or one that already ended the login, is a plain logout (%s)', async (e) => {
    login()
    const s = setup({ logoutError: e })
    expect(await main(['logout'], s.io)).toBe(0)
    expect(s.err()).toBe('')
    expect(logins()[0]).toBeUndefined()
  })

test('logout when the server does not answer still logs out here, and says the login still works there', async () => {
  login()
  const s = setup({ logoutError: new TypeError('fetch failed') })
  expect(await main(['logout'], s.io)).toBe(0)
  expect(logins()[0]).toBeUndefined()
  expect(s.err()).toContain('https://server.test did not answer, so this login still works there until "Sign out everywhere"')
})

test('logout when not logged in says so and exits 0', async () => {
  const s = setup()
  expect(await main(['logout'], s.io)).toBe(0)
  expect(s.out()).toBe('Not logged in.\n')
})

test('logout takes no arguments', async () => {
  login()
  const s = setup()
  expect(await main(['logout', 'x'], s.io)).toBe(2)
  expect(logins()[0]).toBeDefined()
})

test('owner commands after logout say to log in', async () => {
  login()
  await main(['logout'], setup().io)
  const s = setup()
  expect(await main(['ls'], s.io)).toBe(1)
  expect(s.err()).toContain('volo login')
})

test('rm deletes on the server and removes everything of the agent here: its record, lock, log and scratch folder', async () => {
  login(); saveAgent()
  for (const dir of ['logs', 'scratch/rev-air']) mkdirSync(join(home, dir), { recursive: true })
  for (const file of ['logs/rev-air.log', 'agents/rev-air.lock', 'scratch/rev-air/settings.json', 'logs/api-air.log']) writeFileSync(join(home, file), '')
  const s = setup()
  expect(await main(['rm', 'rev@air'], s.io)).toBe(0)
  expect(s.calls).toContainEqual(['remove', OWNER, 'rev-air'])
  expect(readdirSync(join(home, 'agents'))).toEqual([])
  expect(readdirSync(join(home, 'logs'))).toEqual(['api-air.log'])
  expect(readdirSync(join(home, 'scratch'))).toEqual([])
})

test('rm of an agent without local state still deletes on the server', async () => {
  login()
  const s = setup()
  expect(await main(['rm', 'rev@air'], s.io)).toBe(0)
  expect(s.calls).toContainEqual(['remove', OWNER, 'rev-air'])
})

test.each([['ls'], ['send', 'rev@air', 'hi'], ['rotate', 'rev@air'], ['rm', 'rev@air']])(
  'with no server at all, the commands say how to start one: %s', async (...argv) => {
    const s = setup()
    expect(await main(argv, s.io)).toBe(1)
    expect(s.err()).toBe('No agent runs here, and this machine is not logged in. Start one with "volo up", or log in with "volo login".\n')
  })

test.each([['rotate', 'rev'], ['rm', 'rev'], ['send', 'Bad_Name@air', 'hi'], ['send', 'rev@air'], ['rotate'], ['rm']])(
  'address without "@" or a missing argument is rejected with usage, exit 2: %j', async (...argv) => {
    login()
    const s = setup()
    expect(await main(argv, s.io)).toBe(2)
    expect(s.err()).toMatch(/usage/i)
    expect(s.calls).toHaveLength(0)
  })

const REMOTE = 'https://server.test'
const twoAgents = { [REMOTE]: [status('rev-air', true, 0), status('api-air', true, 0), status('api-box', true, 0)] }

test('room add moves agents named with or without their machine into a room and says where it is', async () => {
  login()
  const s = setup({ lists: twoAgents })
  expect(await main(['room', 'add', 'crew', 'rev', 'api@air'], s.io)).toBe(0)
  expect(s.calls).toContainEqual(['changeRoom', REMOTE, 'crew', { add: ['rev-air', 'api-air'] }])
  expect(s.out()).toBe('crew  quiet  3 of 100 turns\n  rev@air\n  api@air\nThe room is on https://server.test. Write to it with: volo send crew "<text>"\n')
})

const OTHER = { relay: 'https://other.test', ownerToken: 'OTHER-OWNER' }
const twoLogins = () => writeLogins([{ relay: REMOTE, ownerToken: OWNER }, OTHER])

test('a login to another server is kept beside the first, and one to a server already logged in to takes its place', async () => {
  login()
  const s = setup({ env: { VOLO_OWNER_TOKEN: 'OTHER-OWNER' } })
  expect(await main(['login', '--host', 'https://other.test'], s.io)).toBe(0)
  expect(s.out()).toBe('Logged in to https://other.test\nAn agent is put on it when started with: volo up <harness command> --server other.test\n')
  expect(logins()).toEqual([{ relay: REMOTE, ownerToken: OWNER }, OTHER])
  expect(await main(['login', '--host', REMOTE], setup({ env: { VOLO_OWNER_TOKEN: 'NEWER' } }).io)).toBe(0)
  expect(logins()).toEqual([{ relay: REMOTE, ownerToken: 'NEWER' }, OTHER])
})

test('a server whose host is "local" is refused: the name is this machine\'s own server\'s', async () => {
  const s = setup({ env: { VOLO_OWNER_TOKEN: OWNER } })
  expect(await main(['login', '--host', 'https://local'], s.io)).toBe(1)
  expect(s.err()).toBe('volo calls this machine\'s own server "local"; reach this one by another name or by its address.\n')
  expect(logins()).toEqual([])
})

test('logged in to several servers, logout asks which, and leaves the one named by its host or its URL', async () => {
  twoLogins()
  const asked = setup()
  expect(await main(['logout'], asked.io)).toBe(1)
  expect(asked.err()).toBe('This machine is logged in to server.test and other.test; say which to leave: volo logout --host <server>\n')
  expect(logins()).toHaveLength(2)
  const s = setup()
  expect(await main(['logout', '--host', 'other.test'], s.io)).toBe(0)
  expect(s.calls).toContainEqual(['logout', 'OTHER-OWNER'])
  expect(logins()).toEqual([{ relay: REMOTE, ownerToken: OWNER }])
  twoLogins()
  expect(await main(['logout', '--host', REMOTE], setup().io)).toBe(0)
  expect(logins()).toEqual([OTHER])
  const unknown = setup()
  expect(await main(['logout', '--host', 'nowhere.test'], unknown.io)).toBe(1)
  expect(unknown.err()).toBe('This machine is not logged in to nowhere.test; "volo login --host <its URL>" logs it in.\n')
})

const onBoth = () => writeAgent({ id: 'rev-air', address: 'rev@air', harness: 'claude', started: true, cwd: '/work/rev', links: {
  local: { relay: LOCAL.url, agentToken: AGENT }, 'server.test': { relay: REMOTE, agentToken: AGENT }, 'other.test': { relay: OTHER.relay, agentToken: AGENT } } })

test('rm --server deletes the agent on that server alone, with the copies waiting for it', async () => {
  twoLogins(); onBoth()
  const body = { sourceId: 's', text: 'hi', createdAt: 1, origin: 'local' as const }
  writeOutbox('rev-air', [{ link: 'other.test', body }, { link: 'server.test', body }])
  const s = setup({ local: LOCAL })
  expect(await main(['rm', 'rev@air', '--server', 'other.test'], s.io)).toBe(0)
  expect(s.calls.filter((c) => c[0] === 'remove')).toEqual([['remove', 'OTHER-OWNER', 'rev-air']])
  expect(s.out()).toBe('Removed rev@air from https://other.test; "volo up" in /work/rev starts it again on its other servers.\n')
  expect(Object.keys(readAgent('rev-air')!.links)).toEqual(['local', 'server.test'])
  expect(readOutbox('rev-air')).toEqual([{ link: 'server.test', body }])
})

test('rm --server refuses the only server an agent is on beside this machine, one it is not on, and an agent of another machine', async () => {
  twoLogins(); saveAgent()
  const last = setup({ local: LOCAL })
  expect(await main(['rm', 'rev@air', '--server', 'server.test'], last.io)).toBe(1)
  expect(last.err()).toBe('https://server.test is the only server rev@air is on beside this machine. Put it on another first, with ' +
    '"volo up <harness command> --server <server>" in its folder, or remove it everywhere with "volo rm rev@air".\n')
  const absent = setup({ local: LOCAL })
  expect(await main(['rm', 'rev@air', '--server', 'other.test'], absent.io)).toBe(1)
  expect(absent.err()).toBe('rev@air is not on https://other.test; "volo ls rev@air" shows its servers.\n')
  const far = setup({ local: LOCAL })
  expect(await main(['rm', 'far@box', '--server', 'other.test'], far.io)).toBe(1)
  expect(far.err()).toBe('far@box is not an agent of this machine; run this where it runs.\n')
  expect([...last.calls, ...absent.calls, ...far.calls].filter((c) => c[0] === 'remove')).toEqual([])
  expect(Object.keys(readAgent('rev-air')!.links)).toEqual(['server.test'])
})

test('room add --server makes a new room on the server named, and leaves one that exists where it is', async () => {
  twoLogins()
  const lists = { ...twoAgents, [OTHER.relay]: twoAgents[REMOTE] }
  const s = setup({ local: LOCAL, lists })
  expect(await main(['room', 'add', 'crew', 'rev', '--server', 'other.test'], s.io)).toBe(0)
  expect(s.calls).toContainEqual(['changeRoom', OTHER.relay, 'crew', { add: ['rev-air'] }])
  expect(s.out()).toContain('The room is on https://other.test.')
  const held = setup({ local: LOCAL, lists, rooms: { [REMOTE]: [crew()] } })
  expect(await main(['room', 'add', 'crew', 'rev', '--server', 'other.test'], held.io)).toBe(1)
  expect(held.err()).toBe('The room crew is on https://server.test, and a room stays on its server.\n')
  expect(held.calls.filter(([c]) => c === 'changeRoom')).toEqual([])
  const elsewhere = setup({ local: LOCAL, lists })
  expect(await main(['room', 'pause', 'crew', '--server', 'other.test'], elsewhere.io)).toBe(2)
})

test('logged in, a room is made on the remote server; one that exists stays on its server, an agent with no address there is refused, and so is one in a room on the other server', async () => {
  login()
  const both = { [LOCAL.url]: [status('rev-air', true, 0), status('api-air', true, 0), status('web-air', true, 0)], ...twoAgents }
  const fresh = setup({ local: LOCAL, lists: both })
  expect(await main(['room', 'add', 'crew', 'rev'], fresh.io)).toBe(0)
  expect(fresh.calls).toContainEqual(['changeRoom', REMOTE, 'crew', { add: ['rev-air'] }])
  expect(fresh.out()).toContain('The room is on https://server.test.')

  const local = setup({ local: LOCAL, lists: both })
  expect(await main(['room', 'add', 'crew', 'web'], local.io)).toBe(1)
  expect(local.err()).toBe('web has no address on https://server.test, where the room is made; "volo ls -l" shows each agent\'s addresses, ' +
    'and "volo up <harness command> --server server.test" in its folder gives it one there.\n')

  const old = setup({ local: LOCAL, lists: both, rooms: { [LOCAL.url]: [crew({ agents: [] })] } })
  expect(await main(['room', 'add', 'crew', 'api@box'], old.io)).toBe(1)
  expect(old.err()).toBe('api@box has no address on this machine, where the room is; "volo ls -l" shows each agent\'s addresses.\n')
  for (const s of [local, old]) expect(s.calls.filter(([c]) => c === 'changeRoom')).toHaveLength(0)

  const there = setup({ local: LOCAL, lists: both, rooms: { [REMOTE]: [crew({ agents: [{ id: 'api-box', address: 'api@box' }] })] } })
  expect(await main(['room', 'add', 'crew', 'rev'], there.io)).toBe(0)
  expect(there.calls).toContainEqual(['changeRoom', REMOTE, 'crew', { add: ['rev-air'] }])

  const taken = setup({ local: LOCAL, lists: both, rooms: { [LOCAL.url]: [crew({ name: 'far' })] } })
  expect(await main(['room', 'add', 'near', 'rev'], taken.io)).toBe(1)
  expect(taken.err()).toBe('rev@air is in the room far on this machine, and an agent is in one room at a time; take it out with: volo room rm far rev@air\n')
  expect(taken.calls.filter(([c]) => c === 'changeRoom')).toHaveLength(0)
})

test.each([
  [['room', 'add', 'crew', 'api'], 'api is api@air and api@box; use the full address.\n'],
  [['room', 'add', 'crew', 'ghost'], 'ghost has no address on https://server.test, where the room is made; "volo ls -l" shows each agent\'s addresses, ' +
    'and "volo up <harness command> --server server.test" in its folder gives it one there.\n'],
  [['room', 'pause', 'crew'], 'There is no room crew; "volo room" lists them, and "volo room add crew <agent>..." makes it.\n'],
  [['send', 'crew', 'hi'], 'There is no room crew; "volo room" lists them, and "volo room add crew <agent>..." makes it.\n'],
])('a room command that cannot be done says why and changes nothing: %j', async (argv, said) => {
  login()
  const s = setup({ lists: twoAgents })
  expect(await main(argv, s.io)).toBe(1)
  expect(s.err()).toBe(said)
  expect(s.calls.filter(([c]) => c === 'changeRoom' || c === 'post')).toHaveLength(0)
})

test('room add passes on the server\'s own reason for refusing', async () => {
  login()
  const s = setup({ lists: twoAgents, changeError: new ServerError(409, 'rev@air cannot join a room yet: update volo there and start it again.') })
  expect(await main(['room', 'add', 'crew', 'rev'], s.io)).toBe(1)
  expect(s.err()).toBe('rev@air cannot join a room yet: update volo there and start it again.\n')
})

test('room lists each room with its state, and a server from before rooms is named as one to update', async () => {
  login()
  const s = setup({ rooms: { [REMOTE]: [crew({ quiet: false, agents: [{ id: 'rev-air', address: 'rev@air', working: Date.now() - 65_000 }] }), crew({ name: 'idle', agents: [], paused: 'turns' })] } })
  expect(await main(['room'], s.io)).toBe(0)
  expect(s.out()).toBe('crew  working  3 of 100 turns\n  rev@air  working 1m\nidle  paused after 100 turns  3 of 100 turns\n  no agents\n')
  const waits = setup({ rooms: { [REMOTE]: [crew({ quiet: false, agents: [{ id: 'rev-air', address: 'rev@air', waiting: true, busy: true },
    { id: 'api-air', address: 'api@air', offline: true }] })] } })
  expect(await main(['room'], waits.io)).toBe(0)
  expect(waits.out()).toBe('crew  working  3 of 100 turns\n  rev@air  has a turn waiting behind a message of its own\n  api@air  offline: takes its turn when it is back\n')
  const none = setup()
  expect(await main(['room'], none.io)).toBe(0)
  expect(none.out()).toBe('No rooms yet; make one with "volo room add <room> <agent>...".\n')
  const old = setup({ oldServers: [REMOTE] })
  expect(await main(['room'], old.io)).toBe(1)
  expect(old.err()).toMatch(/server\.test/)
})

test('room --json prints each room with where it is, its state and its agents', async () => {
  login()
  const working = Date.now() - 65_000
  const s = setup({ rooms: { [REMOTE]: [crew({ quiet: false, agents: [{ id: 'rev-air', address: 'rev@air', working }, { id: 'api-air', address: 'api@air', offline: true }] })] } })
  expect(await main(['room', '--json'], s.io)).toBe(0)
  expect(JSON.parse(s.out())).toEqual([{ name: 'crew', on: 'server.test', status: 'working', turns: 3, limit: 100,
    agents: [{ id: 'rev-air', address: 'rev@air', working: new Date(working).toISOString() }, { id: 'api-air', address: 'api@air', offline: true }] }])
  const none = setup()
  expect(await main(['room', '--json'], none.io)).toBe(0)
  expect(none.out()).toBe('[]\n')
})

test('room rm takes agents out, or with none named removes the room; pause, resume and turns change it', async () => {
  login()
  const s = setup({ rooms: { [REMOTE]: [crew()] } })
  for (const argv of [['rm', 'crew', 'api'], ['pause', 'crew'], ['resume', 'crew'], ['turns', 'crew', '20'], ['turns', 'crew', 'none'], ['rm', 'crew']])
    expect(await main(['room', ...argv], s.io)).toBe(0)
  expect(s.calls.filter(([c]) => c === 'changeRoom' || c === 'closeRoom')).toEqual([
    ['changeRoom', REMOTE, 'crew', { remove: ['api-air'] }], ['changeRoom', REMOTE, 'crew', { paused: true }],
    ['changeRoom', REMOTE, 'crew', { paused: false }], ['changeRoom', REMOTE, 'crew', { turns: 20 }],
    ['changeRoom', REMOTE, 'crew', { turns: null }], ['closeRoom', REMOTE, 'crew']])
  expect(s.out()).toContain('Removed the room crew and its conversation; its agents stay.\n')
})

test.each([['room', 'open', 'crew'], ['room', 'add', 'Bad_Name', 'rev'], ['room', 'add', 'crew'], ['room', 'turns', 'crew', '0'], ['room', 'pause', 'crew', 'rev'], ['send', 'crew']])(
  'a malformed room command is rejected with usage, exit 2: %j', async (...argv) => {
    login()
    const s = setup({ rooms: { [REMOTE]: [crew()] } })
    expect(await main(argv, s.io)).toBe(2)
    expect(s.calls.filter(([c]) => c === 'changeRoom' || c === 'post')).toHaveLength(0)
  })

test('send to a room posts as the captain and prints each agent\'s post until the room is quiet', async () => {
  login()
  const s = setup({ rooms: { [REMOTE]: [crew()] }, feed: [
    { posts: [{ seq: 8, from: 'rev@air', text: 'on it', at: 2 }], state: crew({ quiet: false }) },
    { posts: [], state: crew({ quiet: false }) },
    { posts: [{ seq: 9, from: 'api@air', text: 'done\ntoo', at: 3 }], state: crew() }] })
  expect(await main(['send', 'crew', 'ship', 'it'], s.io)).toBe(0)
  expect(s.calls).toContainEqual(['post', REMOTE, 'crew', 'ship it'])
  expect(s.calls.filter(([c]) => c === 'posts')).toEqual([['posts', 'crew', 7], ['posts', 'crew', 8], ['posts', 'crew', 8]])
  expect(s.out()).toBe('rev@air:\non it\n\napi@air:\ndone\ntoo\n\n')
  expect(s.slept).toEqual([1000, 1000])
})

test('send to a room with --json prints the posts once the room is quiet, with who was offline or failed', async () => {
  login()
  const s = setup({ rooms: { [REMOTE]: [crew()] }, feed: [
    { posts: [{ seq: 8, from: 'rev@air', text: 'on it', at: 2 }], state: crew({ quiet: false }) },
    { posts: [], state: crew({ agents: [{ id: 'rev-air', address: 'rev@air' }, { id: 'api-air', address: 'api@air', offline: true },
      { id: 'web-air', address: 'web@air', failed: 'exit 1' }] }) }] })
  expect(await main(['send', 'crew', 'ship', 'it', '--json'], s.io)).toBe(0)
  expect(JSON.parse(s.out())).toEqual({ room: 'crew', status: 'quiet', posts: [{ from: 'rev@air', text: 'on it', at: new Date(2).toISOString() }],
    offline: ['api@air'], failed: [{ address: 'web@air', error: 'exit 1' }] })
  expect(s.err()).toBe('')
  const quick = setup({ rooms: { [REMOTE]: [crew()] } })
  expect(await main(['send', 'crew', 'go', '--no-wait', '--json'], quick.io)).toBe(0)
  expect(JSON.parse(quick.out())).toEqual({ room: 'crew', seq: 7 })
})

test.each<[string, RoomState, string]>([
  ['everyone passed', crew(), 'Everyone passed.\n'],
  ['an agent was offline', crew({ agents: [{ id: 'rev-air', address: 'rev@air' }, { id: 'api-air', address: 'api@air', offline: true }] }),
    'api@air is offline; it takes its turn when it is back.\n'],
  ['a turn failed', crew({ agents: [{ id: 'rev-air', address: 'rev@air', failed: 'exit 1' }] }), 'rev@air failed its turn and posted nothing: exit 1\n'],
])('send to a room that goes quiet with no post says why: %s', async (_case, state, said) => {
  login()
  const s = setup({ rooms: { [REMOTE]: [crew()] }, feed: [{ posts: [], state }] })
  expect(await main(['send', 'crew', 'go'], s.io)).toBe(0)
  expect(s.out()).toBe('')
  expect(s.err()).toBe(said)
})

test('send to a room stops when the room pauses and says how to go on; --no-wait and files', async () => {
  login()
  const s = setup({ rooms: { [REMOTE]: [crew()] }, feed: [{ posts: [], state: crew({ quiet: false, paused: 'turns' }) }] })
  expect(await main(['send', 'crew', 'go'], s.io)).toBe(0)
  expect(s.err()).toBe('crew is paused after 100 turns; "volo room resume crew" lets it go on.\n')
  const quick = setup({ rooms: { [REMOTE]: [crew()] } })
  expect(await main(['send', 'crew', 'go', '--no-wait'], quick.io)).toBe(0)
  expect(quick.calls.filter(([c]) => c === 'posts')).toHaveLength(0)
  const file = setup({ rooms: { [REMOTE]: [crew()] } })
  expect(await main(['send', 'crew', 'look', '--file', 'x.png'], file.io)).toBe(1)
  expect(file.err()).toBe('A room takes text only for now; send the file to an agent, by its address.\n')
})

test('captured output of every command never contains the owner token or an agent token', async () => {
  const all: string[] = []
  for (const argv of [['ls'], ['send', 'rev@air', 'hi'], ['send', 'rev@air', 'hi', '--no-wait'], ['rotate', 'rev@air'],
    ['rm', 'rev@air'], ['login', '--host', 'https://server.test'], ['logout'], ['bogus']]) {
    login(); saveAgent()
    const s = setup({ env: { VOLO_OWNER_TOKEN: OWNER }, messages: [msg('queued'), msg('done', { reply: 'ok' })] })
    await main(argv, s.io)
    all.push(s.text())
  }
  expect(all.join('')).not.toContain(OWNER)
  expect(all.join('')).not.toContain(AGENT)
})

test.each(['http://server.test', 'http://localhost.evil.test', 'ftp://server.test'])(
  'login refuses %s before reading or sending the token', async (url) => {
    const s = setup({ isTTY: true, secret: 'TYPED' })
    let asked = false
    s.io.promptSecret = async () => { asked = true; return 'TYPED' }
    expect(await main(['login', '--host', url], s.io)).toBe(1)
    expect(s.err()).toContain('must use https')
    expect(asked).toBe(false)
    expect(s.calls).toHaveLength(0)
    expect(logins()[0]).toBeUndefined()
  })

test('login --http takes a plain http server, and still refuses what is not http', async () => {
  const s = setup({ env: { VOLO_OWNER_TOKEN: 'TOK' } })
  expect(await main(['login', '--host', 'http://server.test', '--http'], s.io)).toBe(0)
  expect(logins()[0]?.relay).toBe('http://server.test')
  expect(await main(['login', '--host', 'ftp://server.test', '--http'], s.io)).toBe(1)
  expect(s.err()).toContain('must use https')
})

test.each(['http://localhost:8788', 'http://127.0.0.1:8788', 'http://[::1]:8788'])('login allows plain http for %s', async (url) => {
  const s = setup({ env: { VOLO_OWNER_TOKEN: 'TOK' } })
  expect(await main(['login', '--host', url], s.io)).toBe(0)
  expect(logins()[0]?.relay).toBe(url)
})

test('every command but up and volo claude lets the process end on its own, so piped output is not cut off', () => {
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never)
  try {
    for (const argv of [['ls'], ['send'], ['rotate'], ['rm'], ['login'], ['logout'], ['bogus'], [], ['--name', 'x', 'up']]) {
      settle(argv, 3)
      expect(process.exitCode).toBe(3)
      process.exitCode = undefined
    }
    expect(exit).not.toHaveBeenCalled()
    for (const argv of [['up'], ['claude'], ['--name', 'x', '--messages-only', 'claude', '-c']]) settle(argv, 1)
    expect(exit.mock.calls).toEqual([[1], [1], [1]])
  } finally { exit.mockRestore(); process.exitCode = undefined }
})

const offline = { 'https://server.test': new TypeError('fetch failed') }
const unanswered = 'https://server.test did not answer: fetch failed\n'

test('ls with the remote server unreachable lists the local agents and marks their remote state unknown', async () => {
  login(); saveBoth()
  const s = setup({ local: LOCAL, lists: { [LOCAL.url]: [status('rev-air', true, 1)] }, listErrorOn: offline })
  expect(await main(['ls'], s.io)).toBe(0)
  expect(s.out().trim().split('\n')[1]).toMatch(/^rev@air\s+claude\s+local online, server.test unknown\s+1$/)
  expect(s.err()).toBe(unanswered)
})

test('rotate prints each new url as it is issued and names a server that did not answer', async () => {
  login()
  const s = setup({ local: LOCAL, rotateErrorOn: offline })
  expect(await main(['rotate', 'rev@air'], s.io)).toBe(1)
  expect(s.out()).toBe('local:       http://localhost:8787/a/rev-air/NEW\n')
  expect(s.err()).toBe(unanswered)
})

test('rm with a server that did not answer removes the worker where it can and keeps it on this machine', async () => {
  login(); saveAgent()
  const s = setup({ local: LOCAL, removeErrorOn: offline })
  expect(await main(['rm', 'rev@air'], s.io)).toBe(1)
  expect(s.calls.filter((c) => c[0] === 'remove').map((c) => c[1])).toEqual(['LOCAL-OWNER', OWNER])
  expect(readAgent('rev-air')).toBeDefined()
  expect(s.err()).toBe(unanswered + 'Run "volo rm rev@air" again once it answers.\n')
})

test('send goes through the remote server when the local one does not answer', async () => {
  login()
  const s = setup({ local: LOCAL, sendErrorOn: { [LOCAL.url]: new TypeError('fetch failed') }, messages: [msg('done', { reply: 'remote answer' })] })
  expect(await main(['send', 'rev@air', 'hi'], s.io)).toBe(0)
  expect(s.out()).toBe('remote answer\n')
})

const issuedOn = (calls: unknown[][]) => calls.filter((c) => c[0] === 'chat').map((c) => [c[1], c[2]])

const SIGNIN_NOTE = 'Each link signs one browser in, once, within 5 minutes. The chat then stays at the server\'s address.\n'

test('chat prints a one-time sign-in link for each server', async () => {
  login()
  const s = setup({ local: LOCAL })
  expect(await main(['chat'], s.io)).toBe(0)
  expect(s.out()).toBe(`local:       ${LOCAL.url}/signin/CODE1\nserver.test: ${REMOTE}/signin/CODE2\n${SIGNIN_NOTE}`)
  expect(issuedOn(s.calls)).toEqual([[LOCAL.url, 'LOCAL-OWNER'], [REMOTE, OWNER]])
  expect(s.text()).not.toContain(OWNER)
})

test('a server from before the chat is told to restart with this version', async () => {
  login()
  const s = setup({ local: LOCAL, oldServers: [REMOTE] })
  expect(await main(['chat'], s.io)).toBe(1)
  expect(s.out()).toBe(`local:       ${LOCAL.url}/signin/CODE1\n${SIGNIN_NOTE}`)
  expect(s.err()).toBe(`${REMOTE} runs an older volo server; restart it with this version.\n`)
})

test('an older volo cloud is not to be redeployed: it updates with each release', async () => {
  login()
  const s = setup({ local: LOCAL, oldServers: [REMOTE], env: { VOLO_CLOUD_URL: REMOTE } })
  expect(await main(['chat'], s.io)).toBe(1)
  expect(s.err()).toBe('volo cloud (server.test) runs an older volo; it is updated with each release, so try again in a few minutes.\n')
})

test('chat with no server running and no login says so', async () => {
  const s = setup()
  expect(await main(['chat'], s.io)).toBe(1)
  expect(s.err()).toBe('No agent runs here, and this machine is not logged in. Start one with "volo up", or log in with "volo login".\n')
})

test('chat takes no arguments', async () => {
  const s = setup()
  expect(await main(['chat', '--rotate'], s.io)).toBe(2)
  expect(s.err()).toContain('chat takes no arguments')
})

test('a close spelling or an alias is that harness, and an unknown name is not', async () => {
  const typo = setup()
  expect(await main(['up', 'curso'], typo.io)).toBe(1)
  expect(typo.err()).toContain('Using cursor for "curso".')
  expect(typo.err()).toContain('"cursor-agent" is not on PATH')
  expect(typo.err()).not.toContain('Unknown harness')

  const alias = setup()
  expect(await main(['up', 'cursor-agent'], alias.io)).toBe(1)
  expect(alias.err()).not.toContain('Using cursor')
  expect(alias.err()).toContain('"cursor-agent" is not on PATH')

  const unknown = setup()
  expect(await main(['up', 'vim'], unknown.io)).toBe(2)
  expect(unknown.err()).toContain('Unknown harness "vim" (expected claude, codex, pi or cursor)')
})

// An agent of this machine on a server it is logged in to, working in a folder with a file sent with a message, a file
// of yours in .volo, and volo's entries beside yours in Cursor's hooks file.
function uninstallable() {
  login()
  const work = tmp('volo-work-')
  writeAgent({ id: 'rev-air', address: 'rev@air', harness: 'cursor', started: false, cwd: work,
    links: { local: { relay: 'http://localhost:8787', agentToken: AGENT }, 'server.test': { relay: 'https://server.test', agentToken: AGENT } } })
  mkdirSync(join(work, '.volo', 'uploads', 'm1'), { recursive: true })
  writeFileSync(join(work, '.volo', 'uploads', 'm1', 'a.png'), '')
  writeFileSync(join(work, '.volo', '.gitignore'), '*\n')
  mkdirSync(join(work, '.cursor'))
  writeFileSync(join(work, '.cursor', 'hooks.json'), JSON.stringify({ version: 1, hooks: { stop: [{ command: 'say done' }, { command: 'true', volo: true }] } }))
  return work
}

test('uninstall says what it removes and asks; no answer but yes removes nothing, and with no terminal it needs --yes', async () => {
  const work = uninstallable()
  const s = setup({ isTTY: true })
  s.io.ask = async () => 'n'
  expect(await main(['uninstall', '--keep-install'], s.io)).toBe(1)
  expect(s.out()).toContain('rev@air, on this machine\'s server and https://server.test, with its messages')
  expect(s.out()).toContain('logins     https://server.test')
  expect(s.out()).toContain(`${join(work, '.volo')}`)
  expect(s.out()).toContain('It keeps your harnesses and their sessions, and the volo command.')
  expect(s.out()).toMatch(/Nothing removed\.\n$/)
  const quiet = setup()
  expect(await main(['uninstall', '--keep-install'], quiet.io)).toBe(1)
  expect(quiet.err()).toContain('run it in a terminal, or with --yes')
  expect(s.calls.concat(quiet.calls).filter((c) => c[0] === 'remove' || c[0] === 'logout')).toEqual([])
  expect(readAgent('rev-air')).toBeDefined()
  expect(existsSync(join(work, '.volo', 'uploads'))).toBe(true)
})

test('uninstall removes the agents on their servers and the logins, then volo\'s files here and in their folders, leaving yours', async () => {
  const work = uninstallable()
  writeFileSync(join(work, '.volo', 'notes.md'), 'mine')
  const s = setup()
  expect(await main(['uninstall', '--yes', '--keep-install'], s.io)).toBe(0)
  expect(s.calls.filter((c) => c[0] === 'remove' || c[0] === 'logout')).toEqual([['remove', OWNER, 'rev-air'], ['logout', OWNER]])
  expect(existsSync(home)).toBe(false)
  expect(readdirSync(join(work, '.volo'))).toEqual(['notes.md'])
  expect(JSON.parse(readFileSync(join(work, '.cursor', 'hooks.json'), 'utf8'))).toEqual({ version: 1, hooks: { stop: [{ command: 'say done' }] } })
  expect(s.out()).toMatch(/volo is uninstalled\.\n$/)
})

test('a server that does not answer stops uninstall before anything here goes; --offline leaves what is there', async () => {
  const work = uninstallable()
  const s = setup({ removeErrorOn: { 'https://server.test': new Error('fetch failed') } })
  expect(await main(['uninstall', '--yes', '--keep-install'], s.io)).toBe(1)
  expect(s.err()).toContain('https://server.test did not answer: fetch failed')
  expect(s.err()).toContain('Nothing on this machine was removed.')
  expect(readAgent('rev-air')).toBeDefined()
  expect(await main(['uninstall', '--yes', '--keep-install', '--offline'], s.io)).toBe(0)
  expect(existsSync(home)).toBe(false)
  expect(existsSync(join(work, '.volo'))).toBe(false)
  expect(existsSync(join(work, '.cursor', 'hooks.json'))).toBe(true)
})

test('uninstall leaves a session open in a terminal alone: it is quit there first', async () => {
  login(); saveAgent()
  const stop = registerWorker({ id: 'rev-air' })
  try {
    const s = setup()
    expect(await main(['uninstall', '--yes', '--keep-install'], s.io)).toBe(1)
    expect(s.err()).toContain('Quit the sessions open in a terminal first: rev@air.')
    expect(readAgent('rev-air')).toBeDefined()
  } finally { stop() }
})

test('uninstall of a volo that install.sh and npm did not install says it stays', async () => {
  login()
  const s = setup()
  expect(await main(['uninstall', '--yes'], s.io)).toBe(0)
  expect(s.out()).toContain('This volo was not installed by install.sh or "npm install -g": remove it the way it was installed.')
})
