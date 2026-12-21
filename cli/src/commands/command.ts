import { spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util'
import { notFound, ServerClient, ServerError } from '../servers/client.js'
import { ensureLocalServer, liveWorkers, startBackgroundServer } from '../servers/local.js'
import { listAgents, otherServers, readAgent } from '../state/agents.js'
import { addLogin, host, isCloud, loginAt, logins, serverName, type Login } from '../state/login.js'
import type { processes } from '../worker/turn.js'
import type { serve } from '../worker/worker.js'
import { agentIdentity } from '../protocol/identity.js'
import { MAX_FILE_MB, MAX_FILES, ROOM_TURNS } from '../protocol/limits.js'
import type { restart } from './restart.js'

export type Io = {
  stdout: (s: string) => void
  stderr: (s: string) => void
  isTTY: boolean
  onReady?: (id: string) => void
  promptSecret?: (question: string) => Promise<string>
  ask?: (question: string) => Promise<string>
  env: NodeJS.ProcessEnv
  hostname?: () => string
  makeClient?: (url: string) => ServerClient
  serve?: typeof serve
  processes?: typeof processes
  serverBundle?: string
  serverStop?: AbortSignal
  openUrl?: (url: string) => void
  sleep?: (ms: number) => Promise<void>
  localServer?: (o: { start: boolean }) => Promise<{ url: string; ownerToken: string } | { problem: string }>
  restart?: typeof restart
  fetch?: typeof fetch
  WebSocket?: typeof WebSocket
}
export type Command = (argv: string[], io: Io) => Promise<number>

export const USAGE = `usage: volo <command>

  up <harness command> [--name <name>] [--machine <m>] [--cwd <dir>] [--turn-timeout <minutes>] [--new]
     [--watch] [--server <server>]... [--channel <name>[=<value>]]... [--about <text>]
     start an agent here in the background, named like volo-swift-falcon (reused on the next run here). The harness
     command is claude, codex, pi or cursor-agent, with its own options in quotes: volo up 'claude --model opus'.
     --watch keeps it in this terminal, showing its steps, until Ctrl-C. --server puts it on a server this machine is
     logged in to, beside the ones it is on; a new agent is put on the first login when none is named. --channel
     takes its messages from a channel too, or from channels alone when volo is not one of them: the package
     volo-channel-<name>, or a channel module's path; volo is its servers, volo=<server> is --server. --about says
     what it is for, kept for later ups (--about '' forgets it); without it, the folder's README says
  down [<name@machine>] [--all]  take this folder's agents offline, or the one named, or all on this machine; they
     keep their names, pages and conversations for the next up
  logs [<name@machine>] [-f] [-n <lines>]  print the end of the log of this folder's agent, or of the one named, as it
     runs in the background; -f keeps printing what it adds, -n sets how many lines (50)
  [--name <name>] [--machine <m>] [--messages-only] claude|pi|cursor [<its options>]
     run Claude Code, Pi or Cursor here as usual, as an agent: messages from the chat come in while it is idle, and turns typed
     in it are copied to the chat (--messages-only keeps them here)
  [--about <text>] claude|codex|pi|cursor [<its options>] --channel <name>[=<value>]...  serve the harness's channels
     until Ctrl-C, terminal or not, as up --watch does; named after Claude Code's --agent when not --name
  login [--host <server-url>]  sign in to volo cloud with GitHub, or log in to your own server with its owner token;
     a machine may be logged in to several servers
  logout [--host <server>]  log out, and end this login on the server; --host says which, when there are several
  ls [<name@machine>] [-l|--long] [--json]  list your agents; -l, or an address, shows each one's details
  send <name@machine> [<text>] [--file <path>]... [--no-wait] [--json]  up to ${MAX_FILES} files, ${MAX_FILE_MB} MB each
  rotate <name@machine>
  rm <name@machine>       take the agent offline and delete it, with its messages, on every server
  rm <name@machine> --server <server>  delete it on that server only: it keeps its others
  room [--json]           list your rooms: agents and you, the captain, in one conversation on one mission
  room add <room> <agent>... [--server <server>]  move agents into a room, made if it is new, on the first login or
     on the server named; an agent is in one room at a time
  room rm <room> [<agent>...]  take agents out, or with none named remove the room
  room pause|resume <room>     hold the room, or let it go on
  room turns <room> <n|none>   how many turns the agents may take after a message of yours (${ROOM_TURNS})
  send <room> <text> [--no-wait] [--json]  write to a room as its captain, and print what the agents answer
  chat                    print one-time links that sign a browser in to the chat
  slack --dispatcher <name@machine> [--server <server>]  answer Slack: each request goes to the agent it starts
     with, or the one the dispatcher agent picks and briefs from what was said before it; the reply is posted in the
     thread. It reads SLACK_APP_TOKEN and SLACK_BOT_TOKEN, and serves the first login, or the server named
  slack --mailbox <port>  answer Slack without a server: the bot keeps a mailbox for each agent, which pulls its
     requests from this port under its name and replies to it ("--channel slack=<bot url>"), with no credential; a
     request goes to the agent it starts with, the one its thread is with, or the only one
  serve [--port <port>]   run the local server in the foreground (up starts it on its own)
  serve --url <https url> --data <folder> [--port <port>]  run a server for the machines on your network: they log
     in to it with "volo login --host <https url>" and its owner token, kept in the folder; with --http on both,
     the address may be plain http, for a private network you trust
  doctor [--fix] [--json]  check this CLI, the servers and the agents here; --fix clears stale worker records
  update                  install the latest version
  uninstall [--yes] [--offline] [--keep-install]  remove volo from this machine and its servers: its agents with their
     messages, its logins, its files here and in each agent's folder, and the command itself; it says what first and
     asks. --offline leaves what is on a server that does not answer; --keep-install keeps the command
  --version
`

export class Refusal extends Error {}
export class UsageError extends Error {}

export function portOption(value: string | number): number {
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UsageError('--port must be a port number')
  return port
}

export const LOOPBACK = ['localhost', '127.0.0.1', '[::1]']
// A server on another machine is reached over https, so its tokens never cross the network in plain text, unless the
// user says with --http that the network is theirs to trust.
export function refuseHttp(protocol: string, hostname: string, http = false): void {
  if (protocol !== 'https:' && !(protocol === 'http:' && (http || LOOPBACK.includes(hostname)))) {
    throw new Refusal('The server URL must use https (plain http only for localhost, 127.0.0.1 or [::1], ' +
      'or with --http on a private network you trust).')
  }
}

export function agentId(address: string | undefined): string {
  const [name, machine, ...extra] = (address ?? '').split('@')
  const identity = name && machine && !extra.length ? agentIdentity(name, machine) : undefined
  if (!identity || 'error' in identity) throw new UsageError('address must look like name@machine')
  return identity.id
}

export function guarded(command: Command): Command {
  return async (argv, io) => {
    try { return await command(argv, io) } catch (e) {
      const usage = e instanceof UsageError
      io.stderr(usage ? `${(e as Error).message}\n${USAGE}` : `${(e as Error).message}\n`)
      return usage ? 2 : 1
    }
  }
}

export function onPath(binary: string, PATH: string | undefined): boolean {
  return (PATH ?? '').split(delimiter).filter(Boolean).some((dir) => {
    try {
      const file = join(dir, binary)
      accessSync(file, constants.X_OK)
      return statSync(file).isFile()
    } catch { return false }
  })
}

export const downloads = (io: Io) => io.env.VOLO_DOWNLOAD_URL ?? 'https://volo.science'

export function parseOptions<O extends ParseArgsOptionsConfig, P extends boolean = false>(args: string[], options: O, allowPositionals?: P) {
  try { return parseArgs({ args, options, allowPositionals, strict: true }) } catch (e) { throw new UsageError((e as Error).message) }
}

// The local server is the one bundled with the CLI that started it: workers of an older volo keep theirs running.
// volo cloud is redeployed by each release, minutes after the CLI is published.
export const olderServer = ({ name, url }: { name: string; url: string }, env: NodeJS.ProcessEnv) => name === 'local'
  ? `${url} runs an older volo server, kept running by workers of an older volo; stop them, then run "volo up" again.`
  : isCloud(url, env) ? `${serverName(url, env)} runs an older volo; it is updated with each release, so try again in a few minutes.`
    : `${url} runs an older volo server; restart it with this version.`

export const newClient = (io: Io, url: string) => (io.makeClient ?? ((u) => new ServerClient(u)))(url)

export const localServer = (io: Io, start: boolean) => (io.localServer ?? ((o) =>
  ensureLocalServer({ env: io.env, start: o.start ? (port) => startBackgroundServer(io.env, port) : undefined })))({ start })

export type OwnedServer = { name: string; url: string; owner: string; client: ServerClient }

const owned = (io: Io, l: Login): OwnedServer => ({ name: host(l.relay), url: l.relay, owner: l.ownerToken, client: newClient(io, l.relay) })

// A server named by its URL, or by its host as volo prints it: one this machine is logged in to.
export function loggedIn(server: string, io: Io): OwnedServer {
  const login = loginAt(/^https?:/.test(server) && URL.canParse(server) ? host(server) : server, io.env)
  if (!login) throw new Refusal(`This machine is not logged in to ${server}; "volo login --host <its URL>" logs it in.`)
  return owned(io, login)
}

// The owner's servers on this machine: the local server and the ones it is logged in to. The local server runs only
// while an agent here does, so it is started only for an agent of this machine with a local address, which it keeps; it
// stops again on its own.
export async function servers(io: Io, id?: string): Promise<OwnedServer[]> {
  const found: OwnedServer[] = []
  const local = await localServer(io, Boolean(id && readAgent(id)?.links.local))
  if (!('problem' in local)) found.push({ name: 'local', url: local.url, owner: local.ownerToken, client: newClient(io, local.url) })
  else if (liveWorkers()) io.stderr('The local server does not answer; run "volo doctor".\n')
  found.push(...logins(io.env).map((l) => owned(io, l)))
  if (!found.length) {
    throw new Refusal('No agent runs here, and this machine is not logged in. Start one with "volo up", or log in with "volo login".')
  }
  return found
}

// A line about one server, under its name; width, the longest name, lines up the lines of several.
export const labelled = (name: string, text: string, width: number) => `${`${name}:`.padEnd(Math.max(7, width + 1))} ${text}\n`

// An agent's conversation in its server's chat.
export const chatLink = (url: string, id: string) => `${url}/#${id}`
// What --json prints on stdout: one JSON document, without its undefined fields. Errors stay text on stderr.
export const printJson = (io: Io, value: unknown) => io.stdout(`${JSON.stringify(value, null, 2)}\n`)

// Runs on every server as soon as it answers: one that does not know the worker is skipped, and one that does not answer
// is named. Returns the servers that did not answer; fails when every server that answered did not know the worker.
// each is given the longest server name, to line up what it prints.
export async function onEvery<T>(io: Io, run: (r: OwnedServer) => Promise<T>, each: (r: OwnedServer, v: T, width: number) => void,
  id?: string): Promise<string[]> {
  const unanswered: string[] = []
  let served = 0, missing: unknown
  const found = await servers(io, id), width = Math.max(...found.map((r) => r.name.length))
  for (const r of found) {
    try { each(r, await run(r), width); served++ } catch (e) {
      if (e instanceof ServerError) { if (!notFound(e)) throw e; missing = e; continue }
      io.stderr(`${r.name === 'local' ? `The local server (${r.url})` : serverName(r.url, io.env)} did not answer: ${(e as Error).message}\n`)
      unanswered.push(r.name)
    }
  }
  if (!served && !unanswered.length) throw missing
  return unanswered
}

// Agents that run here on no server but the local one gain an address on the first login when restarted; a later
// login is for the agents started with --server.
export async function saveLogin(io: Io, url: string, ownerToken: string, who?: string): Promise<void> {
  const first = addLogin({ relay: url, ownerToken }, io.env)
  const name = serverName(url, io.env)
  io.stdout(`Logged in to ${name}${who ? ` as ${who}` : ''}\n`)
  if (!first) {
    io.stdout(`An agent is put on it when started with: volo up <harness command> --server ${host(url)}\n`)
    return
  }
  const elsewhere = listAgents().filter((a) => !otherServers(a).length)
  if (!elsewhere.length) return
  const local = (await servers(io)).find((r) => r.name === 'local')
  const listed = local ? await local.client.list(local.owner).catch(() => []) : []
  const running = new Set(listed.filter((a) => a.online).map((a) => a.id))
  const restart = elsewhere.filter((a) => running.has(a.id)).map((a) => a.address).sort()
  if (restart.length) io.stdout(`Restart ${restart.join(', ')} to give ${restart.length > 1 ? 'them' : 'it'} an address on ${name} too.\n`)
}

export function openUrl(io: Io, url: string): void {
  if (io.openUrl) return io.openUrl(url)
  spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
}
