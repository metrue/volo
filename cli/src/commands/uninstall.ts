import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, realpathSync, rmdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, sep } from 'node:path'
import { hooksIn, dropHooks } from '../live/cursor.js'
import { notFound, ServerError } from '../servers/client.js'
import { stopLocalServer, stopWorkers, workerRecords } from '../servers/local.js'
import { listAgents, otherServers, type AgentState } from '../state/agents.js'
import { alive, home } from '../state/files.js'
import { host, isCloud, loginAt, logins, serverName } from '../state/login.js'
import { loggedIn, parseOptions, Refusal, type Io } from './command.js'
import { installation, type Installation } from './update.js'

// volo uninstall [--yes] [--offline] [--keep-install]: removes volo from this machine and its servers. The servers go
// first, while this machine still holds the tokens to remove its agents there; one that does not answer stops it before
// anything here is touched, unless --offline. Each step can be run again.
export async function uninstall(argv: string[], io: Io): Promise<number> {
  const { values } = parseOptions(argv, { yes: { type: 'boolean' }, offline: { type: 'boolean' }, 'keep-install': { type: 'boolean' } })
  const running = workerRecords().filter((w) => alive(w.pid)), agents = listAgents()
  const open = running.filter((w) => !w.argv).map((w) => agents.find((a) => a.id === w.id)?.address ?? `pid ${w.pid}`)
  if (open.length) throw new Refusal(`Quit the sessions open in a terminal first: ${open.join(', ')}.`)
  const plan = planFor(io, agents, values['keep-install'] ? undefined : installation(io))
  io.stdout(shown(io, plan, running.length))
  if (!values.yes) {
    if (!io.isTTY || !io.ask) throw new Refusal('volo uninstall asks before it removes anything: run it in a terminal, or with --yes.')
    if (!/^y(es)?$/i.test((await io.ask('Remove all of this? [y/N]')).trim())) { io.stdout('Nothing removed.\n'); return 1 }
  }

  const unanswered = await leaveServers(io, plan.servers)
  if (unanswered.length && !values.offline) {
    io.stderr(`Nothing on this machine was removed. Run "volo uninstall" again once ${unanswered.length > 1 ? 'they answer' : 'it answers'}, ` +
      `or with --offline to leave volo's agents there.\n`)
    return 1
  }
  const left = await stopWorkers(running, io.sleep)
  if (left.length || !(await stopLocalServer(io.sleep))) {
    throw new Refusal(`volo's processes did not stop${left.length ? ` (pid ${left.map((w) => w.pid).join(', ')})` : ''}; kill them, then run this again.`)
  }
  for (const cwd of plan.folders) clean(cwd)
  rmSync(home(), { recursive: true, force: true })
  removeInstall(io, plan.install)
  io.stdout(`volo is uninstalled.${plan.cloud ? ' Your volo cloud account stays: close it from the app or the chat.' : ''}\n`)
  if (!plan.install && !values['keep-install']) io.stdout('This volo was not installed by install.sh or "npm install -g": remove it the way it was installed.\n')
  return 0
}

type Plan = { agents: AgentState[]; servers: Map<string, AgentState[]>; signedIn: string[]; folders: string[]; cloud: boolean
  install?: { at: Installation; links: string[] } }

function planFor(io: Io, agents: AgentState[], at?: Installation): Plan {
  const signedIn = logins(io.env)
  const servers = new Map(signedIn.map((l) => [host(l.relay), [] as AgentState[]]))
  for (const a of agents) for (const s of otherServers(a)) servers.set(s, [...servers.get(s) ?? [], a])
  const folders = [...new Set(agents.flatMap((a) => a.cwd ? [a.cwd] : []))]
    .filter((cwd) => existsSync(join(cwd, '.volo')) || hooksIn(cwd))
  return { agents, servers, folders, signedIn: signedIn.map((l) => serverName(l.relay, io.env)),
    cloud: signedIn.some((l) => isCloud(l.relay, io.env)),
    install: at && { at, links: at.by === 'install.sh' ? linksInto(io, at.dir) : [] } }
}

function shown(io: Io, p: Plan, processes: number): string {
  const tilde = (path: string) => path.startsWith(homedir() + sep) ? `~${path.slice(homedir().length)}` : path
  const lines = ['volo removes, from this machine and its servers:']
  const row = (what: string, text: string) => lines.push(`  ${what.padEnd(10)} ${text}`)
  for (const a of p.agents) {
    const on = [...a.links.local ? ["this machine's server"] : [], ...otherServers(a).map((s) => named(io, s))]
    row(a === p.agents[0] ? 'agents' : '', `${a.address}${on.length ? `, on ${on.join(' and ')}` : ''}, with its messages`)
  }
  if (p.signedIn.length) row('logins', p.signedIn.join(', '))
  if (processes) row('processes', `${processes} agent${processes > 1 ? 's' : ''} running, and the local server`)
  row('folders', [home(), ...p.folders.map((f) => join(f, '.volo'))].map(tilde).join(', '))
  if (p.install) row('install', p.install.at.by === 'npm' ? '@metrue/volo, with "npm rm --global"' : [p.install.at.dir, ...p.install.links].map(tilde).join(', '))
  lines.push(`It keeps${p.cloud ? ' your volo cloud account,' : ''} your harnesses and their sessions${p.install ? '' : ', and the volo command'}.`)
  return `${lines.join('\n')}\n`
}

const named = (io: Io, server: string) => { const l = loginAt(server, io.env); return l ? serverName(l.relay, io.env) : server }

// Each agent goes on each server it is on, then this machine's login there. Returns what did not answer.
async function leaveServers(io: Io, servers: Map<string, AgentState[]>): Promise<string[]> {
  const unanswered: string[] = []
  for (const [name, agents] of servers) {
    const said = named(io, name)
    if (!loginAt(name, io.env)) {
      io.stderr(`${agents.map((a) => a.address).join(', ')} stay on ${said}: this machine is no longer logged in there ("volo login --host ${said}").\n`)
      unanswered.push(name)
      continue
    }
    const server = loggedIn(name, io)
    try {
      for (const a of agents) await server.client.remove(server.owner, a.id).catch((e) => { if (!notFound(e)) throw e })
      await server.client.logout(server.owner, AbortSignal.timeout(5000)).catch((e) => { if (!(e instanceof ServerError && e.status < 500)) throw e })
      io.stdout(`Left ${said}.\n`)
    } catch (e) {
      io.stderr(`${said} did not answer: ${(e as Error).message}\n`)
      unanswered.push(name)
    }
  }
  return unanswered
}

// What volo put in an agent's folder: the files sent with messages, and its entries in Cursor's hooks file.
function clean(cwd: string) {
  rmSync(join(cwd, '.volo', 'uploads'), { recursive: true, force: true })
  rmSync(join(cwd, '.volo', '.gitignore'), { force: true })
  try { rmdirSync(join(cwd, '.volo')) } catch { /* yours, or gone */ }
  dropHooks(cwd)
}

// install.sh's link to the command, in the folder it was told or its default, or in any folder on the PATH.
function linksInto(io: Io, dir: string): string[] {
  const root = realpathSync(dir) + sep
  const folders = new Set([io.env.VOLO_BIN_DIR, join(homedir(), '.local', 'bin'), ...(io.env.PATH ?? '').split(delimiter)].filter(Boolean) as string[])
  return [...folders].map((f) => join(f, 'volo')).filter((link) => {
    try { return lstatSync(link).isSymbolicLink() && realpathSync(link).startsWith(root) } catch { return false }
  })
}

function removeInstall(io: Io, install: Plan['install']) {
  if (!install) return
  if (install.at.by === 'npm') {
    if (spawnSync('npm', ['rm', '--global', '@metrue/volo'], { stdio: 'inherit', env: io.env }).status) {
      io.stderr('"npm rm --global @metrue/volo" failed; run it yourself to remove the command.\n')
    }
    return
  }
  for (const link of install.links) rmSync(link, { force: true })
  rmSync(install.at.dir, { recursive: true, force: true })
}
