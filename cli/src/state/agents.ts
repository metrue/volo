import { readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { CopyBody, Harness } from '../protocol/types.js'
import { ensureDir, home, readJson, takeLock, writeJsonAtomic } from './files.js'
import { host } from './login.js'

type Link = { relay: string; agentToken?: string }
// live: the agent of a session someone opened in a terminal, which volo joins but does not run.
// about: what its owner said it is for, with up --about.
// links: the servers the agent is on, "local" for this machine's and each other under its host.
// channels: its other channels, as up --channel gave them.
export type AgentState = { id: string; address: string; harness: Harness
  sessionId?: string; started: boolean; cwd?: string; about?: string; live?: true; links: Record<string, Link>; channels?: string[] }

const agentsDir = () => join(home(), 'agents')
const ID_RE = /^[a-z0-9-]{1,63}$/
function agentFile(id: string): string {
  if (!ID_RE.test(id)) throw new Error(`invalid agent id: ${JSON.stringify(id)}`)
  return join(agentsDir(), `${id}.json`)
}

// Up to 0.48 an agent had one other server, saved as "remote": read, it is under its host, and the copies waiting for
// it follow once the agent is written so.
export function readAgent(id: string): AgentState | undefined {
  const saved = readJson<AgentState>(agentFile(id))
  return saved && { ...saved, links: Object.fromEntries(Object.entries(saved.links).map(([name, link]) =>
    [name === 'remote' ? host(link.relay) : name, link])) }
}

export function writeAgent(s: AgentState): void {
  const file = agentFile(s.id)
  ensureDir(home())
  ensureDir(agentsDir())
  const remote = readJson<AgentState>(file)?.links.remote
  if (remote && !s.links.remote) {
    writeOutbox(s.id, readOutbox(s.id).map((e) => e.link === 'remote' ? { ...e, link: host(remote.relay) } : e))
  }
  writeJsonAtomic(file, s)
}

// The servers the agent is on beside this machine's own.
export const otherServers = (s: AgentState) => Object.keys(s.links).filter((name) => name !== 'local')

// Takes the agent off one server here: its credential there, and the copies waiting for it.
export function removeLink(s: AgentState, name: string): void {
  const { [name]: _, ...links } = s.links
  writeAgent({ ...s, links })
  writeOutbox(s.id, readOutbox(s.id).filter((e) => e.link !== name))
}

// When the agent was last started: its file is written then.
export const startedAt = (id: string) => statSync(agentFile(id)).mtimeMs

// Held by the volo claude serving the agent: starting it elsewhere would take it over.
export function lockAgent(id: string): (() => void) | undefined {
  ensureDir(home())
  ensureDir(agentsDir())
  return takeLock(lockFile(id))
}

const lockFile = (id: string) => agentFile(id).replace(/\.json$/, '.lock')
export const scratchDir = (id: string) => join(home(), 'scratch', id)
export const logFile = (id: string) => join(home(), 'logs', `${id}.log`)

// Everything of the agent's on this machine.
export function removeAgent(id: string): void {
  for (const file of [agentFile(id), outboxFile(id), lockFile(id), logFile(id)]) rmSync(file, { force: true })
  rmSync(scratchDir(id), { recursive: true, force: true })
}

// Copies of finished turns that another server could not take yet.
export type OutboxEntry = { link: string; body: CopyBody }
const outboxFile = (id: string) => agentFile(id).replace(/\.json$/, '.outbox.json')
export const readOutbox = (id: string): OutboxEntry[] => readJson<OutboxEntry[]>(outboxFile(id)) ?? []

export function writeOutbox(id: string, entries: OutboxEntry[]): void {
  if (!entries.length) { rmSync(outboxFile(id), { force: true }); return }
  ensureDir(home())
  ensureDir(agentsDir())
  writeJsonAtomic(outboxFile(id), entries)
}

export function listAgents(): AgentState[] {
  let names: string[]
  try { names = readdirSync(agentsDir()) } catch { return [] }
  return names.filter((n) => n.endsWith('.json') && !n.endsWith('.outbox.json')).flatMap((n) => {
    try { return readAgent(n.slice(0, -5)) ?? [] } catch { return [] }
  })
}
