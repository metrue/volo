import { readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { CopyBody, Harness, LinkName } from '../protocol/types.js'
import { ensureDir, home, readJson, takeLock, writeJsonAtomic } from './files.js'

type Link = { relay: string; agentToken?: string }
// live: the agent of a session someone opened in a terminal, which volo joins but does not run.
export type AgentState = { id: string; address: string; harness: Harness
  sessionId?: string; started: boolean; cwd?: string; live?: true; links: Partial<Record<LinkName, Link>> }

const agentsDir = () => join(home(), 'agents')
const ID_RE = /^[a-z0-9-]{1,63}$/
function agentFile(id: string): string {
  if (!ID_RE.test(id)) throw new Error(`invalid agent id: ${JSON.stringify(id)}`)
  return join(agentsDir(), `${id}.json`)
}

export const readAgent = (id: string): AgentState | undefined => readJson<AgentState>(agentFile(id))

export function writeAgent(s: AgentState): void {
  const file = agentFile(s.id)
  ensureDir(home())
  ensureDir(agentsDir())
  writeJsonAtomic(file, s)
}

// When the agent was last started: its file is written then.
export const startedAt = (id: string) => statSync(agentFile(id)).mtimeMs

// Held by the volo claude serving the agent: starting it elsewhere would take it over.
export function lockAgent(id: string): (() => void) | undefined {
  ensureDir(home())
  ensureDir(agentsDir())
  return takeLock(agentFile(id).replace(/\.json$/, '.lock'))
}

export function removeAgent(id: string): void {
  rmSync(agentFile(id), { force: true })
  rmSync(outboxFile(id), { force: true })
}

// Copies of finished turns that the other server could not take yet.
export type OutboxEntry = { link: LinkName; body: CopyBody }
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
