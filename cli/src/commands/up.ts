import { chmodSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { loginNeeded, permissionsSaid, resolveHarness, type Adapter } from '../adapters/index.js'
import { checkOptions, valuesOf } from '../adapters/options.js'
import { HARNESS_NAMES } from '../protocol/types.js'
import { channelSpecs, loadChannel, shownSpec, VOLO } from '../channels/index.js'
import { registerWorker } from '../servers/local.js'
import { readAgent, scratchDir, writeAgent, type AgentState } from '../state/agents.js'
import { processes } from '../worker/turn.js'
import { serve } from '../worker/worker.js'
import { VERSION } from '../version.js'
import { chatLink, labelled, loggedIn, onPath, parseOptions, Refusal, UsageError, type Io } from './command.js'
import { enrol, serving, unserved, voloChannels } from './links.js'
import { agentNameFor, addressOf } from './names.js'
import { startDetached } from './detach.js'
import { resolveAbout } from './about.js'
import { words } from './words.js'

const DEFAULT_TURN_TIMEOUT_MIN = 120
const MAX_TURN_TIMEOUT_MIN = 1440

export const OPTIONS = {
  name: { type: 'string' }, machine: { type: 'string' }, cwd: { type: 'string' },
  detach: { type: 'boolean', short: 'd' }, watch: { type: 'boolean' }, 'turn-timeout': { type: 'string' }, new: { type: 'boolean' },
  server: { type: 'string', multiple: true }, about: { type: 'string' }, channel: { type: 'string', multiple: true },
  // Ignored: up no longer opens a browser, and scripts and older workers still pass it.
  'no-open': { type: 'boolean' },
} as const
const NO_COMMAND = "Name the harness command: volo up claude, or with its options in quotes: volo up 'claude --model opus'"

// Words as they would be written inside the quotes of a harness command.
export const shown = (ws: string[]) => ws.map((w) => /^[\w@%+=:,./-]+$/.test(w) ? w : `"${w.replace(/["\\$`]/g, '\\$&')}"`).join(' ')

// The harness command is one argument: whatever volo does not know beside it belongs inside its quotes.
function parse(argv: string[]) {
  const { tokens } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: false, tokens: true })
  const stray = tokens.flatMap((t): Array<{ text: string; option?: string }> => t.kind === 'positional' ? [{ text: t.value }]
    : t.kind === 'option' && !Object.hasOwn(OPTIONS, t.name) ? [{ text: t.inlineValue ? `${t.rawName}=${t.value}` : t.rawName, option: t.name }] : [])
  if (stray.some((t) => t.option === 'permissions')) {
    throw new UsageError("volo no longer sets permissions; give the harness its own options, in quotes: volo up 'claude --permission-mode acceptEdits'")
  }
  if (stray[0]?.option) throw new UsageError(`volo up has no ${stray[0].text} option. ${NO_COMMAND}`)
  if (stray.length > 1) throw new UsageError(`Put the harness command in quotes: volo up '${shown(stray.map((t) => t.text))}'`)
  return parseOptions(argv, OPTIONS, true)
}

function directory(path: string): string {
  const abs = resolve(path)
  try {
    if (!statSync(abs).isDirectory()) throw new Error()
    return realpathSync(abs)
  } catch { throw new Refusal(`--cwd ${abs} is not a directory`) }
}

export async function up(argv: string[], io: Io): Promise<number> {
  const { values, positionals: [command = ''] } = parse(argv)
  let adapter: Adapter, harness: string | undefined, rest: string[], options: string[], sessionId: string | undefined
  try {
    [harness, ...rest] = words(command)
    if (!harness) throw new Error(NO_COMMAND)
    const resolved = resolveHarness(harness)
    adapter = resolved.adapter
    if (resolved.corrected) io.stderr(`Using ${adapter.harness} for ${JSON.stringify(harness)}.\n`)
    ;({ options, sessionId } = checkOptions(adapter, rest))
    if (values.new && sessionId) throw new Error('--new starts a new conversation, and the harness command names one to continue: give one of the two')
  } catch (e) { throw new UsageError((e as Error).message) }
  const timeoutMin = Number(values['turn-timeout'] ?? DEFAULT_TURN_TIMEOUT_MIN)
  if (!(timeoutMin > 0 && timeoutMin <= MAX_TURN_TIMEOUT_MIN)) {
    throw new UsageError(`--turn-timeout must be a number of minutes between 0 and ${MAX_TURN_TIMEOUT_MIN}`)
  }
  const { name: givenName, machine } = addressOf(values, io)

  let unregister: (() => void) | undefined
  try {
    const cwd = directory(values.cwd ?? process.cwd())
    const name = givenName ?? agentNameFor(adapter.harness, machine, cwd)
    if (!onPath(adapter.command, io.env.PATH)) throw new Refusal(`"${adapter.command}" is not on PATH`)

    const saved = readAgent(`${name}-${machine}`)
    if (saved?.live) throw new Refusal(`${saved.address} is a ${HARNESS_NAMES[saved.harness]} session opened in a terminal; give "volo up" another --name.`)
    if (saved && saved.harness !== adapter.harness) {
      throw new Refusal(`${saved.address} was created for ${saved.harness}, not ${adapter.harness}`)
    }
    if (saved?.cwd && saved.cwd !== cwd) {
      throw new Refusal(`${saved.address} was created in ${saved.cwd}; its conversation lives there. Run "volo up" from that directory.`)
    }
    // With no channel named, the agent is on servers alone, as before there were others; --server <server> is
    // --channel volo=<server>.
    const specs = channelSpecs(values.channel), others = specs.filter((c) => c.name !== VOLO)
    const servers = [...values.server ?? [], ...specs.flatMap((c) => c.name === VOLO && c.value ? [c.value] : [])]
    const onServers = others.length < specs.length || !others.length || Boolean(values.server?.length), named = others.map(shownSpec)
    const factories = await Promise.all(others.map((c) => loadChannel(c, cwd)))
    const added = servers.map((s) => loggedIn(s, io))
    const role = adapter.harness === 'claude' ? valuesOf(options, ['--agent']).at(-1) : undefined
    const { about, owned, from } = resolveAbout(values.about, saved, cwd, role)

    // The worker startDetached forks has its launcher waiting on onReady.
    if (!values.watch && !io.onReady) return await startDetached(argv, io)
    const login = loginNeeded(adapter, io.env, cwd), sandbox = adapter.sandbox?.(options, cwd)
    unregister = registerWorker({ id: `${name}-${machine}`, argv, cwd, ...!onServers && { local: false as const } })
    const { enrolled, problems: refused } = onServers
      ? await enrol(io, saved, { name, machine, harness: adapter.harness, cwd, version: VERSION, rooms: true, sandbox, about }, added)
      : { enrolled: [], problems: [] }
    if (!enrolled.length && !others.length) throw unserved(refused)

    const { id, address } = enrolled[0]?.reg ?? { id: `${name}-${machine}`, address: `${name}@${machine}` }
    const state: AgentState = readAgent(id) ?? { id, address, harness: adapter.harness,
      sessionId: adapter.newSession().sessionId, started: false, links: {} }
    state.cwd = cwd
    state.about = owned
    state.channels = named.length ? named : undefined
    const opened = await Promise.all(factories.map((make, i) =>
      make({ value: others[i].value, agent: { id, name, address, cwd, ...about && { about } } })))
    const prompted = enrolled.length > 0 || opened.some((c) => c.prompts)
    const fresh = values.new && state.started
    if (fresh) Object.assign(state, { sessionId: undefined, ...adapter.newSession() })
    for (const e of enrolled) state.links[e.address.name] = { relay: e.address.url, agentToken: e.reg.agentToken }

    // Registering returns the only copy of the URL, so it is printed before anything that can fail, refuse or wait.
    io.stdout(`agent:  ${address}   (${shown([adapter.command, ...rest])})\n`)
    io.stdout(`cwd:    ${cwd}\n`)
    for (const c of named) io.stdout(`channel: ${c}\n`)
    if (about) io.stdout(`about:  ${about}${from ? `   (from ${from}; --about says it in your words)` : ''}\n`)
    const said = permissionsSaid(adapter, options)
    if (said) {
      io.stdout(prompted || !adapter.ask ? `${said}\n`
        : `${HARNESS_NAMES[adapter.harness]} is refused what its settings do not allow: none of its channels shows its prompts.\n`)
    }
    if (sandbox) io.stdout(`sandbox: ${sandbox}, set by your ${adapter.command} options\n`)
    if (fresh) io.stdout(`session: a new conversation; the one before stays with ${adapter.command}\n`)
    if (sessionId && state.started && state.sessionId !== sessionId) {
      io.stdout(`session: ${sessionId}, in place of the agent's own from the first message it answers\n`)
    }
    if (enrolled.length) {
      const width = Math.max(...enrolled.map((e) => e.address.name.length))
      io.stdout("this agent's own page:\n")
      for (const e of enrolled) {
        io.stdout(`  ${labelled(e.address.name, e.reg.url ?? `unchanged, and not stored on this machine; "volo rotate ${address}" issues a new one`, width)}`)
      }
      io.stdout('this agent in the chat:\n')
      for (const e of enrolled) io.stdout(`  ${labelled(e.address.name, chatLink(e.address.url, e.reg.id), width)}`)
    }
    const advice = await login
    if (advice) io.stderr(`${advice}\n`)
    const { served, problems } = serving(io, enrolled, refused)
    if (served.length || others.length) for (const [link, problem] of problems) io.stderr(`The ${link} address is not served: ${problem}\n`)
    writeAgent(state)
    if (!served.length && !others.length) throw unserved(problems)

    const scratch = scratchDir(id)
    mkdirSync(scratch, { recursive: true, mode: 0o700 })
    chmodSync(scratch, 0o700)

    const abort = new AbortController()
    const onSignal = () => {
      abort.abort()
      try { io.stderr('Stopping...\n') } catch { /* the terminal is gone (EIO after SIGHUP) */ }
    }
    const stopSignals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
    for (const s of stopSignals) process.on(s, onSignal)
    try {
      const log = (l: string) => io.stderr(`${l}\n`)
      const open = (io.processes ?? processes)({ adapter: prompted ? adapter : { ...adapter, ask: undefined }, state, options,
        adopt: sessionId, cwd, scratchDir: scratch,
        turnTimeoutMs: timeoutMin * 60_000, log })
      const result = await (io.serve ?? serve)({ channels: [...voloChannels(io, served), ...opened], state, cwd, open, signal: abort.signal, onReady: io.onReady, log })
      if (result === 'replaced') {
        io.stderr(`Another "volo up" took over ${address}.\n`)
        return 1
      }
      return 0
    } finally {
      for (const s of stopSignals) process.off(s, onSignal)
    }
  } finally {
    unregister?.()
  }
}
