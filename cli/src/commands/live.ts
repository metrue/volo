import { spawn } from 'node:child_process'
import { readFileSync, realpathSync, writeFileSync, writeSync } from 'node:fs'
import { constants } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { claude } from '../adapters/claude.js'
import { cursor } from '../adapters/cursor.js'
import { getAdapter, type Adapter } from '../adapters/index.js'
import { ruleFor, valuesOf } from '../adapters/options.js'
import { pi } from '../adapters/pi.js'
import { Bridge, type Edges, type Listener } from '../live/bridge.js'
import { addHooks, Cursor, CURSOR, dropHooks, plugin } from '../live/cursor.js'
import { CLAUDE } from '../live/hooks.js'
import { config } from '../live/mcp.js'
import { live as session, type Texts } from '../live/session.js'
import { harnessEnv } from '../process.js'
import { isHarness, type Harness } from '../protocol/types.js'
import { registerWorker } from '../servers/local.js'
import { lockAgent, logFile, readAgent, removeAgent, scratchDir, startedAt, writeAgent, type AgentState } from '../state/agents.js'
import { ensureDir } from '../state/files.js'
import { serverName } from '../state/login.js'
import { serve } from '../worker/worker.js'
import { VERSION } from '../version.js'
import { resolveAbout } from './about.js'
import { chatLink, onEvery, parseOptions, Refusal, type Io } from './command.js'
import { openLog } from './detach.js'
import { enrol, serving, unserved, voloChannels } from './links.js'
import { addressOf, agentsIn, asName, liveNameFor } from './names.js'
import { shown, up } from './up.js'

const OPTIONS = { name: { type: 'string' }, machine: { type: 'string' }, 'messages-only': { type: 'boolean' },
  channel: { type: 'string', multiple: true }, about: { type: 'string' } } as const
const HOOKS = ['UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'StopFailure',
  'Interrupt', 'Notification', 'SessionEnd', 'CwdChanged']
// The harness starts after this at most, joined or not: the rest of the joining goes on beside it.
const JOIN_MS = 3000
// Time for the last reply and copies once the harness has exited.
const ENDING_MS = 5000
const UNUSED_MS = 7 * 24 * 3600_000

type Seen = { merged?: string; rest: string[] }
type Place = { id: string; cwd: string; machine: string }
// How the harness starts joined to the bridge: its arguments, and the session's edges, the bridge or a layer in front
// of it; said is what volo set up for it, undone by undo once the session ends.
type Launch = { args: string[]; edges: Edges; said?: string; undo?: () => void }
// A harness volo joins in a terminal: merges names the option volo takes out of the given ones to merge its own into,
// and launch starts it for the agent at a place.
type Joinable = { adapter: Adapter; texts: Texts; merges?: string; launch(bridge: Bridge, at: Place, seen: Seen): Launch }

const PI: Texts = { name: 'Pi', starting: "Pi is starting; if this stays, it did not load volo's extension (see its terminal)",
  noChannel: "waiting for volo's extension in Pi", channelStopped: "volo's extension stopped in this session; /reload in the terminal",
  waiting: 'not started yet: Pi holds a message until the run open in its terminal ends' }

const JOINABLE: Record<string, Joinable> = {
  claude: { adapter: claude, texts: CLAUDE, merges: '--settings', launch: launchClaude },
  pi: { adapter: pi, texts: PI,
    launch: (bridge, _, seen) => ({ args: ['-e', script('pi'), `--volo-socket=${bridge.socket}`, ...seen.rest], edges: bridge }) },
  cursor: { adapter: cursor, texts: CURSOR, launch: launchCursor },
}

// volo [--name <name>] [--machine <m>] [--messages-only] [--channel <channel>]... <harness> [its options]: where the harness
// word is, or -1.
export function harnessAt(argv: string[]): number {
  for (let i = 0; i < argv.length; i++) {
    if (isHarness(argv[i])) return i
    const [option, value] = argv[i].startsWith('--') ? argv[i].slice(2).split(/=(.*)/s) : []
    if (!option || !Object.hasOwn(OPTIONS, option)) return -1
    if (OPTIONS[option as keyof typeof OPTIONS].type === 'string' && value === undefined) i++
  }
  return -1
}

// The name the session is given with the harness's own -n or --name: Claude Code and Pi name a session with it, and
// "volo pi --name api" reads as naming the agent too.
export function sessionName(options: string[]): string | undefined {
  let given: string | undefined
  for (let i = 0; i < options.length; i++) {
    const [option, value] = options[i].split(/=(.*)/s)
    if (option === '--') break
    if (option === '--name' || option === '-n') given = value ?? options[++i]
  }
  return given
}

type Ours = { name?: string; machine?: string; 'messages-only'?: boolean; channel?: string[]; about?: string }

// volo's options that the harness does not have, wherever they are given: "volo pi --messages-only" as
// "volo --messages-only pi", and "volo cursor --name api" as "volo --name api cursor", since Cursor names no session.
export function voloOptions(options: string[], names = true): { ours: Ours; options: string[] } {
  const ours: Ours = {}, rest: string[] = []
  for (let i = 0; i < options.length; i++) {
    const [option, value] = options[i].split(/=(.*)/s)
    if (option === '--') { rest.push(...options.slice(i)); break }
    if (option === '--messages-only' && value === undefined) ours['messages-only'] = true
    else if (option === '--machine' || option === '--about') ours[option.slice(2) as 'machine' | 'about'] = value ?? options[++i]
    else if (option === '--channel') (ours.channel ??= []).push(value ?? options[++i])
    else if (!names && (option === '--name' || option === '-n')) ours.name = value ?? options[++i]
    else rest.push(options[i])
  }
  return { ours, options: rest }
}

// What volo needs of a harness's options: nothing when the harness opens no session in this terminal with them, else the
// value it would read of the option volo merges into (the last one given) and the options without it.
export function scan(a: Adapter, options: string[], merges?: string): Seen | undefined {
  const rest: string[] = []
  let merged: string | undefined, prompt = false
  for (let i = 0; i < options.length; i++) {
    const word = options[i]
    if (word === '--') { rest.push(...options.slice(i)); break }
    const rule = ruleFor(a, word, !word.startsWith('-') && !prompt)
    if (rule && 'alone' in rule) return undefined
    if (!word.startsWith('-')) {
      prompt = true
      rest.push(word)
      continue
    }
    const eq = word.indexOf('='), name = eq > 0 ? word.slice(0, eq) : word
    const value = eq > 0 ? word.slice(eq + 1) : a.takes.includes(word) && i + 1 < options.length ? options[++i] : undefined
    if (name === merges && value !== undefined) merged = value
    else rest.push(...(eq > 0 || value === undefined ? [word] : [word, value]))
  }
  return { merged, rest }
}

type Settings = { hooks?: Record<string, unknown[]>; [key: string]: unknown }

// --settings as claude reads it: a file, or JSON.
export function readSettings(given: string | undefined): Settings {
  if (given === undefined) return {}
  try {
    const settings: unknown = JSON.parse(given.trim().startsWith('{') ? given : readFileSync(given, 'utf8'))
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('not a JSON object')
    return settings as Settings
  } catch (e) { throw new Refusal(`--settings ${given}: ${(e as Error).message}`) }
}

// volo's hooks go after each event's own.
export const withHooks = (settings: Settings, hooks: Record<string, unknown[]>): Settings => ({ ...settings,
  hooks: { ...settings.hooks, ...Object.fromEntries(Object.entries(hooks).map(([e, list]) => [e, [...settings.hooks?.[e] ?? [], ...list]])) } })

const script = (name: string) => fileURLToPath(new URL(`../live/${name}.js`, import.meta.url))
const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`
const entry = (hook: object) => [{ hooks: [hook] }]
const ignore: Listener = { signal() {}, channel() {} }

function hooks(bridge: Bridge): Record<string, unknown[]> {
  const http = entry({ type: 'http', url: bridge.url, timeout: 2 })
  return { SessionStart: entry({ type: 'command', command: [process.execPath, script('hook'), bridge.socket].map(quote).join(' '), timeout: 2 }),
    ...Object.fromEntries(HOOKS.map((e) => [e, http])) }
}

// claude with volo's hooks after your own, in settings of its own, and volo's channel.
function launchClaude(bridge: Bridge, { id }: Place, seen: Seen): Launch {
  const scratch = scratchDir(id)
  ensureDir(scratch)
  const settings = join(scratch, 'settings.json'), mcp = join(scratch, 'mcp.json')
  writeFileSync(settings, JSON.stringify(withHooks(readSettings(seen.merged), hooks(bridge))), { mode: 0o600 })
  writeFileSync(mcp, config(script('channel'), bridge.socket, String(process.pid)), { mode: 0o600 })
  return { args: [`--settings=${settings}`, `--mcp-config=${mcp}`, '--dangerously-load-development-channels=server:volo', ...seen.rest],
    edges: bridge }
}

// cursor-agent with volo's hooks in a plugin of its own, beside your plugins, and the do-nothing entries Cursor needs in
// the project's hooks file, which stay while another volo cursor runs in the folder.
function launchCursor(bridge: Bridge, { id, cwd, machine }: Place, seen: Seen): Launch {
  const dir = join(scratchDir(id), 'cursor')
  plugin(dir, [process.execPath, script('followup'), bridge.socket].map(quote).join(' '))
  const added = addHooks(cwd)
  const undo = () => {
    const others = agentsIn(cwd, machine, (a) => Boolean(a.live) && a.harness === 'cursor' && a.id !== id)
    if (others.every((a) => { const release = lockAgent(a.id); release?.(); return Boolean(release) })) dropHooks(cwd)
  }
  return { args: ['--plugin-dir', dir, ...seen.rest], edges: new Cursor(bridge), undo,
    ...added && { said: "added do-nothing entries to .cursor/hooks.json, which Cursor needs to run volo's hooks; they go when this session ends" } }
}

type Exit = { code: number; reason: string }

// The harness on this terminal. volo leaves Ctrl-C to it, passes on a request to stop, and ends with its exit code.
function run(command: string, args: string[], io: Io): Promise<Exit> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'inherit', env: harnessEnv(io.env) })
    const ignore = () => {}, pass = (s: NodeJS.Signals) => child.kill(s)
    process.on('SIGINT', ignore).on('SIGTERM', pass).on('SIGHUP', pass)
    const done = (exit: Exit) => {
      process.off('SIGINT', ignore).off('SIGTERM', pass).off('SIGHUP', pass)
      resolve(exit)
    }
    child.once('error', (e) => {
      io.stderr(`volo: ${command} did not start: ${e.message}\n`)
      done({ code: 127, reason: `${command} did not start: ${e.message}` })
    })
    child.once('exit', (code, signal) => done(signal ? { code: 128 + (constants.signals[signal] ?? 0), reason: `${command} ended by ${signal}` }
      : { code: code ?? 1, reason: `${command} exited (${code})` }))
  })
}

// volo <harness> [its options] --channel <channel>...: the harness serves its channels, a turn for each message, in the
// foreground, as "volo up --watch" does. It is named as asked, else after Claude Code's --agent, else as up names it.
// --new starts it on a new conversation, as with up.
function channelAgent(adapter: Adapter, given: string[], values: Ours, io: Io): Promise<number> {
  const options = given.filter((o) => o !== '--new'), named = sessionName(options) ?? valuesOf(options, ['--agent']).at(-1)
  const name = values.name ?? (named && asName(named))
  return up([shown([adapter.command, ...options]), ...name ? ['--name', name] : [], ...values.machine ? ['--machine', values.machine] : [],
    ...values.about === undefined ? [] : ['--about', values.about], ...given.includes('--new') ? ['--new'] : [],
    ...values.channel!.flatMap((c) => ['--channel', c]), '--watch'], io)
}

// Runs a session of the harness on this terminal as usual, as an agent: messages from the chat come in while it is idle,
// and turns typed in it are copied to the chat. Whatever keeps volo from joining, the harness starts. Only a session with
// a terminal for its input and output is joined.
export async function live(argv: string[], io: Io): Promise<number> {
  const at = harnessAt(argv), adapter = getAdapter(argv[at])
  const before = parseOptions(argv.slice(0, at), OPTIONS).values, { ours, options: theirs } = voloOptions(argv.slice(at + 1), adapter.takes.includes('--name'))
  const values = { ...ours, ...before, channel: [...before.channel ?? [], ...ours.channel ?? []] }
  if (values.channel.length) return channelAgent(adapter, theirs, values, io)
  const h = JOINABLE[argv[at]]
  if (!h) throw new Refusal(`volo ${argv[at]} takes its messages from channels only: add --channel <name>[=<value>], or serve it with "volo up ${argv[at]}".`)
  const { harness, command } = h.adapter
  const named = sessionName(theirs)
  // One name for both: the session takes the agent's when only volo was given one.
  const options = values.name && !named && h.adapter.takes.includes('--name') ? [...theirs, '--name', values.name] : theirs
  const seen = io.isTTY ? scan(h.adapter, options, h.merges) : undefined
  const { name: given, machine } = addressOf({ ...values, name: values.name ?? (named && asName(named)) }, io)
  const alone = () => run(command, options, io).then((exit) => exit.code)
  if (!seen) return alone()
  const messagesOnly = Boolean(values['messages-only'])
  const cwd = realpathSync(process.cwd())
  const ready = await prepare(given, machine, cwd, h, seen).catch((e: Error) => e)
  if (ready instanceof Error) {
    io.stderr(`volo: ${ready.message}; ${command} starts without volo.\n`)
    return alone()
  }
  const { name, release, bridge, saved, launch } = ready
  const { edges } = launch

  const id = `${name}-${machine}`, address = `${name}@${machine}`
  const fd = openLog(id), log = (line: string) => writeSync(fd, `${line}\n`)
  // The harness ends with this process: whatever goes wrong in volo is logged, and never cuts the session short.
  process.on('uncaughtException', (e) => log(`volo: ${e.stack}`)).on('unhandledRejection', (e) => log(`volo: ${e}`))
  const quiet: Io = { ...io, isTTY: false, stdout: (s) => writeSync(fd, s), stderr: (s) => writeSync(fd, s) }
  const unregister = registerWorker({ id })
  const leave = () => { unregister(); bridge.close(); launch.undo?.(); release() }
  const joining = enrolLive(quiet, saved, { name, machine, cwd, harness, about: values.about }).catch((e: Error) => e)
  const early = await Promise.race([joining, sleep(JOIN_MS)])
  if (early instanceof Error) {
    for (const line of early.message.split('\n')) io.stderr(`volo: ${line}\n`)
    io.stderr(`volo: ${command} starts without volo.\n`)
    leave()
    return alone()
  }
  if (early) announce(io, early, address, messagesOnly, harness)
  else io.stderr(`volo: ${address} joins the chat once its servers answer (log: ${logFile(id)})\n`)
  if (launch.said) io.stderr(`volo: ${launch.said}\n`)

  const exited = run(command, launch.args, io)
  const abort = new AbortController()
  const served = joining.then(async (j) => {
    if (j instanceof Error) throw j
    void tidy(quiet, id, cwd, machine, log).catch((e: Error) => log(`volo did not tidy: ${e.message}`))
    const r = await serve({ channels: voloChannels(quiet, j.served), state: j.state, cwd, signal: abort.signal, log,
      open: session(edges, { texts: h.texts, messagesOnly, exited: exited.then((x) => x.reason) }) })
    if (r === 'replaced') log(`another volo took over ${address}`)
  }).catch((e: Error) => {
    log(`volo does not serve ${address}: ${e.message}`)
    edges.listen(ignore)
  })
  const { code } = await exited
  await Promise.race([served, sleep(ENDING_MS)])
  abort.abort()
  leave()
  return code
}

// The agent this session is, locked to this terminal, and how the harness starts for it: anything in the way is a Refusal.
async function prepare(given: string | undefined, machine: string, cwd: string, h: Joinable, seen: Seen) {
  let release: (() => void) | undefined, bridge: Bridge | undefined
  const take = (n: string) => Boolean(release = lockAgent(`${n}-${machine}`))
  try {
    const { harness } = h.adapter, name = given ?? liveNameFor(harness, machine, cwd, take)
    if (given && !take(given)) throw new Refusal(`${given}@${machine} runs in another terminal`)
    const saved = readAgent(`${name}-${machine}`)
    if (saved && (!saved.live || saved.harness !== harness)) {
      throw new Refusal(`${saved.address} is an agent of "volo ${saved.live ? saved.harness : 'up'}"; give volo ${harness} another --name`)
    }
    if (saved?.cwd && saved.cwd !== cwd) throw new Refusal(`${saved.address} works in ${saved.cwd}`)
    bridge = await Bridge.open()
    return { name, release: release!, bridge, saved, launch: h.launch(bridge, { id: `${name}-${machine}`, cwd, machine }, seen) }
  } catch (e) {
    release?.()
    bridge?.close()
    throw e
  }
}

type Joined = Awaited<ReturnType<typeof enrolLive>>

// Enrols the agent as live and saves it; throws when no server serves it.
async function enrolLive(io: Io, saved: AgentState | undefined, a: { name: string; machine: string; cwd: string; harness: Harness; about?: string }) {
  const { about } = resolveAbout(a.about, saved, a.cwd)
  const { enrolled, problems } = await enrol(io, saved, { ...a, version: VERSION, rooms: true, live: true, about })
  const r = serving(io, enrolled, problems, true)
  const id = `${a.name}-${a.machine}`
  const state: AgentState = { ...readAgent(id) ?? { id, address: `${a.name}@${a.machine}`, harness: a.harness, started: false, links: {} },
    cwd: a.cwd, live: true }
  for (const e of enrolled) state.links[e.address.name] = { relay: e.address.url, agentToken: e.reg.agentToken }
  writeAgent(state)
  if (!r.served.length) throw unserved(r.problems)
  return { ...r, state }
}

function announce(io: Io, j: Joined, address: string, messagesOnly: boolean, harness: Harness) {
  for (const [link, problem] of j.problems) io.stderr(`volo: the ${link} address is not served: ${problem}\n`)
  const urls = j.served.map((e) => e.address.url)
  io.stderr(`volo: ${address}, in the chat at ${j.served.map((e) => chatLink(e.address.url, e.reg.id)).join(' and ')}\n`)
  io.stderr(messagesOnly ? 'volo: turns typed here stay here\n' : `volo: turns typed here are copied to the chat and kept on ` +
    `${urls.map((u) => serverName(u, io.env)).join(' and ')} for 7 days, in plain text; "volo --messages-only ${harness}" keeps them here\n`)
}

// The folder's other live agents that no terminal holds and that nobody started for a week: their sessions ended and
// their messages expired. They are removed, here and on their servers.
async function tidy(io: Io, keep: string, cwd: string, machine: string, log: (line: string) => void) {
  for (const a of agentsIn(cwd, machine, (a) => Boolean(a.live) && a.id !== keep && Date.now() - startedAt(a.id) > UNUSED_MS)) {
    const release = lockAgent(a.id)
    if (!release) continue
    try {
      if (!(await onEvery(io, (r) => r.client.remove(r.owner, a.id), () => {}, a.id)).length) {
        removeAgent(a.id)
        log(`removed ${a.address}, unused for a week`)
      }
    } catch (e) { log(`${a.address} not removed: ${(e as Error).message}`) } finally { release() }
  }
}
