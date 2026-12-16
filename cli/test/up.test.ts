import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { main } from '../src/cli.js'
import type { Io } from '../src/commands/command.js'
import { readAgent, writeAgent, type AgentState } from '../src/state/agents.js'
import { writeConfig } from '../src/state/login.js'
import type { processes } from '../src/worker/turn.js'
import type { serve } from '../src/worker/worker.js'
import { PROTOCOL } from '../src/protocol/version.js'
import { VERSION } from '../src/version.js'
import { ServerError } from '../src/servers/client.js'

const picks = vi.hoisted(() => [] as number[])
vi.mock('node:crypto', async (original) => {
  const crypto = await original<typeof import('node:crypto')>()
  return { ...crypto, randomInt: (max: number) => picks.shift() ?? crypto.randomInt(max) }
})

let home: string
let bin: string
let work: string
const fakeBinary = (b: string, script = '') => { writeFileSync(join(bin, b), `#!/bin/sh\n${script}`); chmodSync(join(bin, b), 0o755) }
beforeEach(() => {
  home = tmp('volo-u-')
  process.env.VOLO_HOME = home
  bin = tmp('volo-bin-')
  work = tmp('volo-work-')
  fakeBinary('claude')
  writeConfig({ relay: 'https://server.test', ownerToken: 'OWNER-SECRET' })
})
const made: string[] = []
const tmp = (p: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), p))); made.push(d); return d }
afterEach(() => { delete process.env.VOLO_HOME; for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }) })

type LocalServer = { relay: string; ownerToken: string } | { problem: string }
const LOCAL = { relay: 'http://localhost:8787', ownerToken: 'LOCAL-OWNER' }
function harness(opts: { regUrl?: string | null; result?: 'stopped' | 'replaced'; path?: string; bootError?: Error; bootErrorOn?: string
  onBoot?: () => void; local?: LocalServer; protocol?: (relay: string) => number | undefined } = {}) {
  const out: string[] = []
  const err: string[] = []
  const both: string[] = []
  const registered: unknown[] = []
  const registeredOn: string[][] = []
  const booted: unknown[][] = []
  const bootedOn: string[][] = []
  const relays: string[] = []
  const workerCalls: Array<Parameters<typeof serve>[0]> = []
  const runs: Array<Parameters<typeof processes>[0]> = []
  const savedAtWorkerStart: Array<ReturnType<typeof readAgent>> = []
  const protocol = (relay: string) => (opts.protocol ? opts.protocol(relay) : PROTOCOL)
  const clientFor = (relay: string) => ({
    async register(owner: string, b: unknown) {
      registered.push(b)
      registeredOn.push([relay, owner])
      return { address: 'rev@air', id: 'rev-air', agentToken: relay === LOCAL.relay ? 'LOCAL-SECRET' : 'AGENT-SECRET',
        protocol: protocol(relay), ...(opts.regUrl === null ? {} : { url: opts.regUrl ?? `${relay}/a/rev-air/KEY` }) }
    },
    async chat() { return { url: `${relay}/signin/CODE` } },
    async logout() {},
    async boot(token: string, id: string, b: unknown) {
      booted.push([token, id, b])
      bootedOn.push([relay, token])
      opts.onBoot?.()
      if (opts.bootError && (!opts.bootErrorOn || opts.bootErrorOn === relay)) throw opts.bootError
      return { address: 'rev@air', id: 'rev-air', agentToken: 'BOOTED-SECRET', protocol: protocol(relay) }
    },
  })
  const io: Io = {
    stdout: (s) => { out.push(s); both.push(s) }, stderr: (s) => { err.push(s); both.push(s) }, isTTY: false,
    env: { PATH: opts.path ?? bin, HOSTNAME: 'x' },
    makeClient: (relay) => { relays.push(relay); return clientFor(relay) as never },
    localServer: async () => opts.local ?? { problem: 'no local server in this test' },
    serve: async (o) => { workerCalls.push(o); savedAtWorkerStart.push(readAgent(o.state.id)); return opts.result ?? 'stopped' },
    processes: (o) => { runs.push(o); return () => ({ send: async () => undefined, close() {} }) },
  }
  return { io, out: () => out.join('\n'), err: () => err.join('\n'), both: () => both.join(''), registered, registeredOn, booted, bootedOn,
    relays, workerCalls, runs, savedAtWorkerStart }
}
const upAs = (command: string, ...a: string[]) => ['up', command, '--watch', '--name', 'rev', '--machine', 'air', '--cwd', work, ...a]
const up = (...a: string[]) => upAs('claude', ...a)

test('up refuses when the harness binary is missing', async () => {
  const h = harness({ path: tmp('empty-') })
  expect(await main(up(), h.io)).toBe(1)
  expect(h.err()).toContain('claude')
  expect(h.err()).toMatch(/PATH/)
  expect(h.registered).toHaveLength(0)
})

test('up says how the harness handles permissions, unless its options decide it', async () => {
  const h = harness()
  expect(await main(up(), h.io)).toBe(0)
  expect(h.out()).toContain('Claude Code asks you in the chat before it does what its settings do not allow.\n')
  fakeBinary('codex')
  const c = harness()
  expect(await main(upAs('codex', '--name', 'cx'), c.io)).toBe(0)
  expect(c.out()).toContain('Codex runs read-only and does not ask; volo up \'codex -s workspace-write\' lets it change files in its folder.\n')
  const set = harness()
  expect(await main(upAs('claude --permission-mode=acceptEdits', '--name', 'set'), set.io)).toBe(0)
  expect(set.out()).not.toContain('asks you')
  expect(set.out()).not.toContain('sandbox:')
})

test('up says what the harness options set its own sandbox to', async () => {
  fakeBinary('codex')
  const h = harness()
  expect(await main(upAs('codex -s workspace-write', '--name', 'cx'), h.io)).toBe(0)
  expect(h.out()).toContain('sandbox: workspace-write, network off, set by your codex options\n')
})

test('up warns when the harness says it is not logged in, names the command that logs it in, and serves all the same', async () => {
  fakeBinary('claude', '[ "$1 $2" = "auth status" ] && echo "Not logged in. Run claude auth login to authenticate."\n')
  const h = harness()
  expect(await main(up(), h.io)).toBe(0)
  expect(h.err()).toContain('Claude Code is not logged in, so its agents cannot answer yet. Log it in with: claude auth login\n')
  expect(h.workerCalls).toHaveLength(1)
  const fine = harness()
  fakeBinary('claude')
  expect(await main(up(), fine.io)).toBe(0)
  expect(fine.err()).not.toContain('logged in')
})

test('up requires login', async () => {
  process.env.VOLO_HOME = tmp('volo-nologin-')
  const h = harness()
  expect(await main(up(), h.io)).toBe(1)
  expect(h.err()).toContain('volo login')
  expect(h.registered).toHaveLength(0)
})

test('up registers, prints the banner without any token, saves state and runs the worker with the harness options', async () => {
  const h = harness()
  expect(await main(upAs('claude --model opus'), h.io)).toBe(0)
  expect(h.registered).toEqual([{ name: 'rev', machine: 'air', harness: 'claude', cwd: readAgent('rev-air')!.cwd, links: ['local', 'remote'], version: VERSION, rooms: true }])
  const text = h.out() + h.err()
  expect(h.out()).toContain('agent:  rev@air   (claude --model opus)\n')
  expect(text).toContain(work)
  expect(text).toContain('https://server.test/a/rev-air/KEY')
  expect(text).not.toContain('OWNER-SECRET')
  expect(text).not.toContain('AGENT-SECRET')
  expect(h.workerCalls).toHaveLength(1)
  expect(h.workerCalls[0]).toMatchObject({ links: [{ agentToken: 'AGENT-SECRET' }], cwd: work })
  expect(h.runs[0]).toMatchObject({ options: ['--model', 'opus'], turnTimeoutMs: 120 * 60_000, cwd: work })
  expect(readAgent('rev-air')).toMatchObject({ address: 'rev@air', harness: 'claude', links: { remote: { relay: 'https://server.test' } }, cwd: work })
  expect(h.savedAtWorkerStart[0]?.links.remote?.agentToken).toBe('AGENT-SECRET')
  expect(readFileSync(join(home, 'agents', 'rev-air.json'), 'utf8')).not.toContain('/a/rev-air/')
})

test('the harness command splits like a shell does, in either kind of quotes, and nothing in it is expanded', async () => {
  const h = harness()
  const command = `claude --append-system-prompt "Say \\"hi\\" to $USER" --model 'a b' --add-dir ~/x\\ y`
  expect(await main(upAs(command), h.io)).toBe(0)
  expect(h.runs[0].options).toEqual(['--append-system-prompt', 'Say "hi" to $USER', '--model', 'a b', '--add-dir', '~/x y'])
})

test('--turn-timeout is in minutes', async () => {
  const h = harness()
  await main(up('--turn-timeout', '2'), h.io)
  expect(h.runs[0].turnTimeoutMs).toBe(120_000)
})

test('machine defaults to the short lowercased hostname with other characters replaced', async () => {
  const h = harness()
  const argv = ['up', 'claude', '--watch', '--name', 'rev', '--cwd', work]
  h.io.hostname = () => 'My_Mac.local'
  await main(argv, h.io)
  expect(h.registered[0]).toMatchObject({ machine: 'my-mac' })
})

const saved = ({ relay = 'https://saved.server', ...o }: Partial<AgentState> & { relay?: string; agentToken?: string } = {}) => {
  const agentToken = 'agentToken' in o ? o.agentToken : 'OLD-SECRET'
  delete o.agentToken
  writeAgent({ id: 'rev-air', address: 'rev@air', harness: 'claude', started: true, sessionId: '11111111-2222-4333-8444-555555555555',
    cwd: work, ...o, links: { remote: agentToken === undefined ? { relay } : { relay, agentToken } } })
}
const unchanged = (link: string) => `${link} unchanged, and not stored on this machine; "volo rotate rev@air" issues a new one`
const unchangedUrl = unchanged('remote:')

test('with a saved agent token, up boots with it on the saved server without the owner token and saves the new token', async () => {
  saved()
  rmSync(join(home, 'config.json'))
  const h = harness()
  expect(await main(up(), h.io)).toBe(0)
  expect(h.registered).toHaveLength(0)
  expect(h.booted).toEqual([['OLD-SECRET', 'rev-air', { harness: 'claude', cwd: readAgent('rev-air')!.cwd, links: ['local', 'remote'], version: VERSION, rooms: true }]])
  expect(h.relays).toEqual(['https://saved.server'])
  expect(h.savedAtWorkerStart[0]).toMatchObject({ links: { remote: { agentToken: 'BOOTED-SECRET' } }, started: true, cwd: work })
  expect(h.workerCalls[0].links[0].agentToken).toBe('BOOTED-SECRET')
  expect(h.out()).toContain(unchangedUrl)
  const text = h.out() + h.err()
  for (const secret of ['OLD-SECRET', 'BOOTED-SECRET', 'OWNER-SECRET']) expect(text).not.toContain(secret)
})

test('a rejected agent token says to log in and run up again, keeps the state file and forgets the token', async () => {
  saved()
  const h = harness({ bootError: new ServerError(401, 'unauthorized') })
  expect(await main(up(), h.io)).toBe(1)
  expect(h.err()).toContain('The saved agent credential for rev@air is no longer valid. ' +
    'The owner must run "volo login --host https://saved.server" and then "volo up" again.')
  expect(h.err()).not.toContain('OLD-SECRET')
  expect(h.workerCalls).toHaveLength(0)
  const state = readAgent('rev-air')
  expect(state).toMatchObject({ sessionId: '11111111-2222-4333-8444-555555555555', started: true, cwd: work })
  expect(state?.links.remote?.agentToken).toBeUndefined()
  const again = harness()
  expect(await main(up(), again.io)).toBe(0)
  expect(again.registered).toHaveLength(1)
  expect(readAgent('rev-air')).toMatchObject({ links: { remote: { agentToken: 'AGENT-SECRET' } }, sessionId: '11111111-2222-4333-8444-555555555555' })
})

test('a rejected agent token does not erase a newer token another up saved meanwhile', async () => {
  saved()
  const h = harness({ bootError: new ServerError(401, 'unauthorized'), onBoot: () => saved({ agentToken: 'NEWER-SECRET' }) })
  expect(await main(up(), h.io)).toBe(1)
  expect(readAgent('rev-air')?.links.remote?.agentToken).toBe('NEWER-SECRET')
})

test('any other boot failure leaves the saved token in place', async () => {
  saved()
  const h = harness({ bootError: new ServerError(502) })
  expect(await main(up(), h.io)).toBe(1)
  expect(h.err()).toContain('server 502')
  expect(readAgent('rev-air')?.links.remote?.agentToken).toBe('OLD-SECRET')
})

test('a server that does not know the harness is reported as an older server to redeploy', async () => {
  saved()
  const h = harness({ bootError: new ServerError(400, 'invalid harness') })
  expect(await main(up(), h.io)).toBe(1)
  expect(h.err()).toContain('runs an older volo server; restart it with this version.')
  expect(readAgent('rev-air')?.links.remote?.agentToken).toBe('OLD-SECRET')
})

test('without a saved agent token, up requires login', async () => {
  saved({ agentToken: undefined })
  rmSync(join(home, 'config.json'))
  const h = harness()
  expect(await main(up(), h.io)).toBe(1)
  expect(h.err()).toContain('volo login')
  expect(h.registered).toHaveLength(0)
})

test('saved state with a different harness is refused before registering', async () => {
  writeAgent({ id: 'rev-air', address: 'rev@air', harness: 'codex', started: true, cwd: work, links: { remote: { relay: 'r' } } })
  const h = harness()
  expect(await main(up(), h.io)).toBe(1)
  expect(h.err()).toContain('codex')
  expect(h.registered).toHaveLength(0)
})

test('saved state with a different working directory is refused and names the original', async () => {
  const other = tmp('volo-other-')
  writeAgent({ id: 'rev-air', address: 'rev@air', harness: 'claude', started: true, cwd: other, links: { remote: { relay: 'r' } } })
  const h = harness()
  expect(await main(up(), h.io)).toBe(1)
  expect(h.err()).toContain(other)
  expect(h.registered).toHaveLength(0)
})

test('a missing --cwd directory is refused', async () => {
  const h = harness()
  expect(await main(up('--cwd', join(work, 'nope')), h.io)).toBe(1)
  expect(h.registered).toHaveLength(0)
})

test('"replaced" prints the takeover message and exits 1', async () => {
  const h = harness({ result: 'replaced' })
  expect(await main(up(), h.io)).toBe(1)
  expect(h.err()).toContain('Another "volo up" took over rev@air.')
})

test('unknown command prints usage and returns 2', async () => {
  const h = harness()
  expect(await main(['bogus'], h.io)).toBe(2)
  expect(h.err()).toMatch(/usage/i)
})

test.each([
  [['up', '--bogus']],
  [['up', '--name']],
  [['up', 'claude', '--name', 'Bad_Name', '--machine', 'air']],
  [['up', 'claude', '--name', 'rev', '--machine', 'air', '--turn-timeout', 'abc']],
  [['up', 'claude', '--name', 'rev', '--machine', 'air', '--turn-timeout', '0']],
  [['up', 'claude', '--name', 'rev', '--machine', 'air', '--turn-timeout', '1441']],
])('bad arguments %j print usage and return 2 without registering', async (argv) => {
  const h = harness()
  expect(await main(argv, h.io)).toBe(2)
  expect(h.err()).toMatch(/usage/i)
  expect(h.registered).toHaveLength(0)
})

test('an empty derived machine name requires --machine', async () => {
  const h = harness()
  h.io.hostname = () => '.local'
  expect(await main(['up', 'claude', '--watch', '--name', 'rev', '--cwd', work], h.io)).toBe(2)
  expect(h.err()).toContain('--machine')
})

const workerLinks = (h: ReturnType<typeof harness>) => h.workerCalls[0].links.map((l) => [l.name, l.agentToken])
test('a session the harness command names is handed to the worker, and saved only once it answers', async () => {
  const id = '11111111-2222-4333-8444-555555555555'
  const h = harness()
  expect(await main(upAs(`claude --resume ${id} --model opus`), h.io)).toBe(0)
  expect(h.out()).toContain(`(claude --resume ${id} --model opus)`)
  expect(h.runs[0].options).toEqual(['--model', 'opus'])
  expect(h.runs[0].adopt).toBe(id)
  expect(readAgent('rev-air')).toMatchObject({ started: false })
  expect(h.out()).not.toContain('session:')
})

test('--new starts the agent a new conversation and says so; with a session named in the command it is refused', async () => {
  saved()
  const h = harness()
  expect(await main(up('--new'), h.io)).toBe(0)
  expect(h.out()).toContain('session: a new conversation; the one before stays with claude\n')
  const state = readAgent('rev-air')!
  expect(state.started).toBe(false)
  expect(state.sessionId).toMatch(/^[0-9a-f-]{36}$/)
  expect(state.sessionId).not.toBe('11111111-2222-4333-8444-555555555555')
  expect(h.workerCalls[0].state).toMatchObject({ sessionId: state.sessionId, started: false })
  const both = harness()
  expect(await main(upAs('claude --resume 99999999-2222-4333-8444-555555555555', '--new'), both.io)).toBe(2)
  expect(both.err()).toContain('--new starts a new conversation, and the harness command names one to continue')
  expect(both.workerCalls).toHaveLength(0)
})

test('naming another session for an agent that has a conversation says so, and leaves the saved one until the other answers', async () => {
  const other = '99999999-2222-4333-8444-555555555555'
  saved()
  const h = harness()
  expect(await main(upAs(`claude --resume ${other}`), h.io)).toBe(0)
  expect(h.out()).toContain(`session: ${other}, in place of the agent's own from the first message it answers\n`)
  expect(readAgent('rev-air')).toMatchObject({ sessionId: '11111111-2222-4333-8444-555555555555', started: true })
})

test.each(['codex -s workspace-write', 'pi --tools read,ls', 'cursor-agent --model gpt-5'])('%s passes its options on', async (command) => {
  const [binary, ...options] = command.split(' ')
  fakeBinary(binary)
  const h = harness()
  expect(await main(upAs(command), h.io)).toBe(0)
  expect(h.runs[0].options).toEqual(options)
})

test.each(['SIGINT', 'SIGTERM', 'SIGHUP'] as const)('%s stops the worker, and up removes its handler afterwards', async (sig) => {
  const before = process.listenerCount(sig)
  const h = harness()
  let aborted: boolean | undefined
  h.io.serve = async (o) => { process.emit(sig, sig); aborted = o.signal.aborted; return 'stopped' }
  expect(await main(up(), h.io)).toBe(0)
  expect(aborted).toBe(true)
  expect(process.listenerCount(sig)).toBe(before)
})

test('a stop signal on a closed terminal still stops the worker', async () => {
  const h = harness({ local: LOCAL })
  let aborted: boolean | undefined
  h.io.stderr = () => { throw Object.assign(new Error('write EIO'), { code: 'EIO' }) }
  h.io.serve = async (o) => { process.emit('SIGHUP', 'SIGHUP'); aborted = o.signal.aborted; return 'stopped' }
  expect(await main(up(), h.io)).toBe(0)
  expect(aborted).toBe(true)
})

test('the URL from a first registration is printed even when saving the state fails', async () => {
  mkdirSync(join(home, 'agents'), { recursive: true })
  mkdirSync(join(home, 'agents', `rev-air.json.${process.pid}.tmp`))
  const h = harness()
  expect(await main(up(), h.io)).toBe(1)
  expect(h.out()).toContain('https://server.test/a/rev-air/KEY')
  expect(h.workerCalls).toHaveLength(0)
})

test('up enrols with the remote server while the local one is still starting', async () => {
  const h = harness()
  h.io.localServer = async () => {
    await vi.waitFor(() => expect(h.registeredOn).toHaveLength(1))
    return LOCAL
  }
  expect(await main(up(), h.io)).toBe(0)
  expect(h.registeredOn).toEqual([['https://server.test', 'OWNER-SECRET'], [LOCAL.relay, 'LOCAL-OWNER']])
  expect(workerLinks(h)).toEqual([['local', 'LOCAL-SECRET'], ['remote', 'AGENT-SECRET']])
})

test('up with no login registers on the local server only and prints the local url', async () => {
  rmSync(join(home, 'config.json'))
  const h = harness({ local: LOCAL })
  expect(await main(up(), h.io)).toBe(0)
  expect(h.registeredOn).toEqual([[LOCAL.relay, 'LOCAL-OWNER']])
  expect(h.out()).toContain('local:  http://localhost:8787/a/rev-air/KEY')
  expect(h.out()).not.toContain('remote:')
  expect(readAgent('rev-air')?.links).toEqual({ local: { relay: LOCAL.relay, agentToken: 'LOCAL-SECRET' } })
  expect(workerLinks(h)).toEqual([['local', 'LOCAL-SECRET']])
  expect(h.out() + h.err()).not.toContain('LOCAL-OWNER')
})

test('up while logged in registers on both and prints both urls; state has two links', async () => {
  const h = harness({ local: LOCAL })
  expect(await main(up(), h.io)).toBe(0)
  expect(h.registeredOn).toHaveLength(2)
  expect(h.registeredOn).toEqual(expect.arrayContaining([[LOCAL.relay, 'LOCAL-OWNER'], ['https://server.test', 'OWNER-SECRET']]))
  expect(h.out()).toContain('local:  http://localhost:8787/a/rev-air/KEY')
  expect(h.out()).toContain('remote: https://server.test/a/rev-air/KEY')
  expect(readAgent('rev-air')?.links).toEqual({ local: { relay: LOCAL.relay, agentToken: 'LOCAL-SECRET' },
    remote: { relay: 'https://server.test', agentToken: 'AGENT-SECRET' } })
  expect(workerLinks(h)).toEqual([['local', 'LOCAL-SECRET'], ['remote', 'AGENT-SECRET']])
})

test('a saved agent boots each link with its own token', async () => {
  writeAgent({ id: 'rev-air', address: 'rev@air', harness: 'claude', started: true, cwd: work,
    links: { local: { relay: LOCAL.relay, agentToken: 'L-OLD' }, remote: { relay: 'https://saved.server', agentToken: 'R-OLD' } } })
  rmSync(join(home, 'config.json'))
  const h = harness({ local: LOCAL })
  expect(await main(up(), h.io)).toBe(0)
  expect(h.registered).toHaveLength(0)
  expect(h.bootedOn).toHaveLength(2)
  expect(h.bootedOn).toEqual(expect.arrayContaining([[LOCAL.relay, 'L-OLD'], ['https://saved.server', 'R-OLD']]))
  expect(h.out()).toContain(unchanged('local: '))
  expect(h.out()).toContain(unchanged('remote:'))
})

test('a local server problem is a warning when there is a remote address, and a failure when there is not', async () => {
  const problem = { problem: 'Port 8787 is used by another program.' }
  const h = harness({ local: problem })
  expect(await main(up(), h.io)).toBe(0)
  expect(h.err()).toContain('The local address is not served: Port 8787 is used by another program.')
  expect(workerLinks(h).map(([name]) => name)).toEqual(['remote'])
  rmSync(join(home, 'config.json'))
  rmSync(join(home, 'agents'), { recursive: true })
  const f = harness({ local: problem })
  expect(await main(up(), f.io)).toBe(1)
  expect(f.err()).toContain('Port 8787 is used by another program.')
  expect(f.err()).toContain('volo login')
  expect(f.workerCalls).toHaveLength(0)
})

test('a remote server on an older protocol is skipped with the redeploy message; the local address is served', async () => {
  const h = harness({ local: LOCAL, protocol: (relay) => (relay === LOCAL.relay ? PROTOCOL : PROTOCOL - 1) })
  expect(await main(up(), h.io)).toBe(0)
  expect(h.err()).toContain('The remote address is not served: https://server.test runs an older volo server; restart it with this version.')
  expect(h.out()).toContain('remote: https://server.test/a/rev-air/KEY')
  expect(workerLinks(h)).toEqual([['local', 'LOCAL-SECRET']])
  expect(readAgent('rev-air')?.links.remote?.agentToken).toBe('AGENT-SECRET')
})

test('a local server on an older protocol is left to its own workers to stop; the remote address is served', async () => {
  const h = harness({ local: LOCAL, protocol: (relay) => (relay === LOCAL.relay ? PROTOCOL - 1 : PROTOCOL) })
  expect(await main(up(), h.io)).toBe(0)
  expect(h.err()).toContain('The local address is not served: http://localhost:8787 runs an older volo server, kept running ' +
    'by workers of an older volo; stop them, then run "volo up" again.')
  expect(workerLinks(h)).toEqual([['remote', 'AGENT-SECRET']])
})

test('the remote server unreachable at start: local is served and the saved remote token is used', async () => {
  saved()
  const h = harness({ local: LOCAL, bootError: new TypeError('fetch failed'), bootErrorOn: 'https://saved.server' })
  expect(await main(up(), h.io)).toBe(0)
  expect(h.err()).toContain('https://saved.server is unreachable (fetch failed); the remote address is served once it answers.')
  expect(workerLinks(h)).toEqual([['local', 'LOCAL-SECRET'], ['remote', 'OLD-SECRET']])
  expect(readAgent('rev-air')?.links.remote?.agentToken).toBe('OLD-SECRET')
})

test('the worker registers itself for the local server\'s lifetime, with its agent and how to start it, and unregisters on exit', async () => {
  const h = harness({ local: LOCAL })
  let during: string[] = [], record: unknown
  h.io.serve = async () => {
    during = readdirSync(join(home, 'relay', 'workers'))
    record = JSON.parse(readFileSync(join(home, 'relay', 'workers', String(process.pid)), 'utf8'))
    return 'stopped'
  }
  expect(await main(up(), h.io)).toBe(0)
  expect(during).toEqual([String(process.pid)])
  expect(record).toMatchObject({ id: 'rev-air', argv: ['claude', '--watch', '--name', 'rev', '--machine', 'air', '--cwd', work], cwd: work })
  expect(readdirSync(join(home, 'relay', 'workers'))).toEqual([])
})

test('the local address brings the local server back when it stops answering', async () => {
  const h = harness({ local: LOCAL })
  const starts: boolean[] = []
  h.io.localServer = async (o) => { starts.push(o.start); return LOCAL }
  h.io.serve = async (o) => { await o.links.find((l) => l.name === 'local')?.revive?.(); return 'stopped' }
  expect(await main(up(), h.io)).toBe(0)
  expect(starts).toEqual([true, true])
})

test('up sends the resolved cwd and the addresses it serves when it registers and when it boots', async () => {
  const h = harness({ local: LOCAL })
  expect(await main(up(), h.io)).toBe(0)
  const cwd = readAgent('rev-air')!.cwd
  const both = expect.objectContaining({ cwd, links: ['local', 'remote'] })
  expect(h.registered).toEqual([both, both])
  const again = harness({ local: LOCAL })
  expect(await main(up(), again.io)).toBe(0)
  expect(again.booted.map(([, , body]) => body)).toEqual([both, both])
})

test('without a login, up reports only its local address', async () => {
  rmSync(join(home, 'config.json'))
  const h = harness({ local: LOCAL })
  expect(await main(up(), h.io)).toBe(0)
  expect(h.registered).toEqual([expect.objectContaining({ cwd: readAgent('rev-air')!.cwd, links: ['local'] })])
})

const claudeAt = (cwd: string, name: string) =>
  writeAgent({ id: `${name}-air`, address: `${name}@air`, harness: 'claude', started: true, cwd, links: {} })

test('up <harness> runs in the current folder, as a new volo- agent on this host', async () => {
  const h = harness()
  h.io.hostname = () => 'Air.local'
  const before = process.cwd()
  process.chdir(work)
  try { expect(await main(['up', 'claude', '--watch'], h.io)).toBe(0) } finally { process.chdir(before) }
  expect(h.registered).toHaveLength(1)
  expect(h.registered[0]).toMatchObject({ machine: 'air', harness: 'claude', cwd: work, version: VERSION })
  expect(h.runs[0].options).toEqual([])
  expect((h.registered[0] as { name: string }).name).toMatch(/^volo-[a-z]+-[a-z]+$/)
})

test('up <harness> without --name resumes the agent it runs in that folder', async () => {
  claudeAt(tmp('volo-other-'), 'elsewhere')
  writeAgent({ id: 'codex-here-air', address: 'codex-here@air', harness: 'codex', started: true, cwd: work, links: {} })
  claudeAt(work, 'volo-keen-heron')
  const h = harness()
  await main(['up', 'claude', '--watch', '--machine', 'air', '--cwd', work], h.io)
  expect(h.registered[0]).toMatchObject({ name: 'volo-keen-heron' })
})

test('up <harness> asks for --name when several agents of that harness work in the folder', async () => {
  claudeAt(work, 'one')
  claudeAt(work, 'two')
  const h = harness()
  expect(await main(['up', 'claude', '--watch', '--machine', 'air', '--cwd', work], h.io)).toBe(1)
  expect(h.err()).toContain('one@air, two@air. Pass --name.')
  expect(h.registered).toHaveLength(0)
})

test('a terminal session\'s agent is never resumed by up, and naming it is refused', async () => {
  writeAgent({ id: 'volo-keen-heron-air', address: 'volo-keen-heron@air', harness: 'claude', started: true, cwd: work, live: true, links: {} })
  const h = harness()
  await main(['up', 'claude', '--watch', '--machine', 'air', '--cwd', work], h.io)
  expect((h.registered[0] as { name: string }).name).not.toBe('volo-keen-heron')
  const named = harness()
  expect(await main(['up', 'claude', '--watch', '--machine', 'air', '--cwd', work, '--name', 'volo-keen-heron'], named.io)).toBe(1)
  expect(named.err()).toContain('volo-keen-heron@air is a Claude Code session opened in a terminal; give "volo up" another --name.')
  expect(named.registered).toHaveLength(0)
})

test('a new volo- name never takes an existing agent\'s name', async () => {
  claudeAt(tmp('volo-other-'), 'volo-swift-falcon')
  picks.push(0, 0, 1, 1)
  const h = harness()
  await main(['up', 'claude', '--watch', '--machine', 'air', '--cwd', work], h.io)
  expect(h.registered[0]).toMatchObject({ name: 'volo-bold-hawk' })
})

test.each([
  { args: ['claud'], note: 'Using claude for "claud".' },
  { args: ['claude-code'] },
  { args: ['claude-code --model opus'] },
])('up resolves $args to the canonical harness', async ({ args, note }) => {
  const h = harness()
  expect(await main(['up', ...args, '--watch', '--machine', 'air', '--cwd', work, '--no-open'], h.io)).toBe(0)
  if (note) expect(h.err()).toContain(note)
  else expect(h.err()).not.toContain('Using claude')
  expect(h.registered[0]).toMatchObject({ harness: 'claude' })
})

test.each([
  [['up'], 'Name the harness command: volo up claude'],
  [['up', '  '], 'Name the harness command: volo up claude'],
  [['up', 'vim'], 'Unknown harness "vim"'],
  [['up', 'claude', 'extra'], "Put the harness command in quotes: volo up 'claude extra'"],
  [['up', 'claude', '--model', 'opus', '--name', 'rev'], "Put the harness command in quotes: volo up 'claude --model opus'"],
  [['up', '-d', 'codex', '--model=o3'], "Put the harness command in quotes: volo up 'codex --model=o3'"],
  [['up', 'claude', '--permissions', 'full'],
    "volo no longer sets permissions; give the harness its own options, in quotes: volo up 'claude --permission-mode acceptEdits'"],
  [['up', '--harness', 'claude'], "volo up has no --harness option. Name the harness command: volo up claude, or with its options in quotes"],
  [['up', '--toString'], 'volo up has no --toString option.'],
  [['up', 'claude', '--append-system-prompt', 'say "hi"'], `Put the harness command in quotes: volo up 'claude --append-system-prompt "say \\"hi\\""'`],
  [['up', 'claude --resume x'], 'claude session id "x" is not a UUID'],
  [['up', 'claude --output-format json'], "--output-format would change how volo runs each message in the agent's one conversation; leave it out of the harness command."],
  [['up', 'claude --bg'], '--bg is for an interactive session, and volo runs the harness without one; leave it out of the harness command.'],
  [['up', 'claude --worktree'], '--worktree with no name makes a new worktree for every message; name it: --worktree <name>.'],
  [['up', 'claude "--model'], 'The harness command has an unclosed "'],
])('up refuses %j with usage', async (argv, message) => {
  const h = harness()
  expect(await main(argv, h.io)).toBe(2)
  expect(h.err()).toContain(message)
  expect(h.registered).toHaveLength(0)
})

test('up links the agent in each server\'s chat and opens it with a one-time sign-in link', async () => {
  const h = harness({ local: LOCAL })
  const opened: string[] = []
  h.io.isTTY = true
  h.io.openUrl = (url) => opened.push(url)
  expect(await main(up(), h.io)).toBe(0)
  expect(opened).toEqual([`${LOCAL.relay}/signin/CODE#rev-air`])
  expect(h.both()).toContain(`this agent's own page:\n  local:  ${LOCAL.relay}/a/rev-air/KEY\n  remote: https://server.test/a/rev-air/KEY\n` +
    `this agent in the chat:\n  local:  ${LOCAL.relay}/#rev-air\n  remote: https://server.test/#rev-air\n`)

  const again = harness({ local: LOCAL, regUrl: null })
  again.io.isTTY = true
  again.io.openUrl = (url) => opened.push(url)
  expect(await main(up(), again.io)).toBe(0)
  expect(again.both()).toContain(`this agent in the chat:\n  local:  ${LOCAL.relay}/#rev-air\n  remote: https://server.test/#rev-air\n`)
  expect(opened).toHaveLength(1)
})

test('logged out, up still links the agent in the remote chat', async () => {
  saved()
  rmSync(join(home, 'config.json'))
  const h = harness({ local: LOCAL })
  expect(await main(up(), h.io)).toBe(0)
  expect(h.both()).toContain('  remote: https://saved.server/#rev-air\n')
})

test.each([
  ['in a terminal, the first up signs the browser in to the agent\'s conversation', { tty: true }, ['https://server.test/signin/CODE#rev-air']],
  ['--no-open keeps it closed', { tty: true, args: ['--no-open'] }, []],
  ['outside a terminal nothing opens', { tty: false }, []],
  ['a later up, with no new URL, opens nothing', { tty: true, regUrl: null }, []],
] as const)('%s', async (_, o, expected) => {
  const h = harness({ regUrl: 'regUrl' in o ? o.regUrl : undefined })
  const opened: string[] = []
  h.io.isTTY = o.tty
  h.io.openUrl = (url) => opened.push(url)
  expect(await main(up(...('args' in o ? o.args : [])), h.io)).toBe(0)
  expect(opened).toEqual(expected)
})
