import { ServerError, type ServerClient } from '../servers/client.js'
import { readAgent, writeAgent, type AgentState } from '../state/agents.js'
import { host, loginCommand, logins, type Login } from '../state/login.js'
import type { Channel } from '../channels/channel.js'
import { voloChannel } from '../channels/volo.js'
import { PROTOCOL } from '../protocol/version.js'
import { localServer, newClient, olderServer, Refusal, type Io } from './command.js'

const NOT_LOGGED_IN = 'Not logged in. Run "volo login" first.'

type Enrolment = Parameters<ServerClient['register']>[1]
type Registration = Awaited<ReturnType<ServerClient['register']>>
type Address = { name: string; url: string; agentToken?: string; owner?: string }
type Enrolled = { client: ServerClient; reg: Registration; address: Address; unreachable?: string }
type Problem = [string, string]

// The agent's servers beside the local one: those it was registered with, as long as it has a credential there or the
// machine a login, and those added; with none, the first login.
function others(saved: AgentState | undefined, added: Address[], logged: Login[]): Address[] {
  const kept = Object.entries(saved?.links ?? {}).flatMap(([name, link]): Address[] => {
    const login = logged.find((l) => host(l.relay) === name)
    return name !== 'local' && (login || link.agentToken)
      ? [{ name, url: login?.relay ?? link.relay, agentToken: link.agentToken, owner: login?.ownerToken }] : []
  })
  const named = added.filter((a) => !kept.some((k) => k.name === a.name))
  return kept.length || named.length ? [...kept, ...named]
    : logged.slice(0, 1).map((l) => ({ name: host(l.relay), url: l.relay, owner: l.ownerToken }))
}

// Enrols the agent with the local server and with its other servers, all at once: the local server may first have to
// start. Each is told whether the agent has an address beside the local one, the local one even if the others then fail.
export async function enrol(io: Io, saved: AgentState | undefined, e: Enrolment, added: Address[] = []): Promise<{ enrolled: Enrolled[]; problems: Problem[] }> {
  const remote = others(saved, added, logins(io.env))
  const enrolment: Enrolment = { ...e, links: remote.length ? ['local', 'remote'] : ['local'] }
  const at = (a: Address) => enrolAt(io, saved, a, enrolment).then((r) => ({ name: a.name, r }))
  const local = async () => {
    const l = await localServer(io, true)
    return 'problem' in l ? { name: 'local', r: l }
      : at({ name: 'local', url: l.url, agentToken: saved?.links.local?.agentToken, owner: l.ownerToken })
  }
  const enrolled: Enrolled[] = [], problems: Problem[] = []
  for (const { name, r } of await Promise.all([local(), ...remote.map(at)])) {
    if ('problem' in r) problems.push([name, r.problem])
    else enrolled.push(r)
  }
  return { enrolled, problems }
}

// The enrolled addresses a worker serves: one that cannot be reached yet is served once it answers, one that speaks
// another protocol, or does not say it knows live agents to a live one, is a problem.
export function serving(io: Io, enrolled: Enrolled[], problems: Problem[], live = false): { served: Enrolled[]; problems: Problem[] } {
  const older: Problem[] = []
  const served = enrolled.filter((e) => {
    if (e.unreachable) {
      io.stderr(`${e.address.url} is unreachable (${e.unreachable}); the ${e.address.name} address is served once it answers.\n`)
    } else if (e.reg.protocol !== PROTOCOL || (live && !e.reg.live)) {
      older.push([e.address.name, olderServer(e.address, io.env)])
      return false
    }
    return true
  })
  return { served, problems: [...problems, ...older] }
}

// A problem with the local server alone means there was no other to try: the owner is not logged in to one.
export const unserved = (problems: Problem[]) =>
  new Refusal([...problems.map(([, p]) => p), ...(problems.some(([name]) => name !== 'local') ? [] : [NOT_LOGGED_IN])].join('\n'))

export function voloChannels(io: Io, served: Enrolled[]): Channel[] {
  const revive = async () => {
    const r = await localServer(io, true)
    if ('problem' in r) io.stderr(`The local server did not come back: ${r.problem}\n`)
  }
  return served.map((e) => voloChannel(e.address.name, e.client, e.reg.agentToken, e.reg.id, e.address.name === 'local' ? revive : undefined))
}

// Boots with the saved agent token, or registers with the server's owner token. A server that cannot be reached keeps the
// saved token, so the worker serves that address as soon as the server answers.
async function enrolAt(io: Io, saved: AgentState | undefined, a: Address, e: Enrolment): Promise<Enrolled | { problem: string }> {
  const client = newClient(io, a.url)
  try {
    if (saved && a.agentToken) {
      try {
        const { name: _name, machine: _machine, ...running } = e
        return { client, address: a, reg: await client.boot(a.agentToken, saved.id, running) }
      } catch (err) {
        if (!(err instanceof ServerError)) {
          return { client, address: a, reg: { id: saved.id, address: saved.address, agentToken: a.agentToken }, unreachable: (err as Error).message }
        }
        if (err.status !== 401) throw err
        forgetAgentToken(saved.id, a.name, a.agentToken)
        if (!a.owner) {
          return { problem: `The saved agent credential for ${saved.address} is no longer valid. ` +
            `The owner must run "${loginCommand(a.url, io.env)}" and then "volo up" again.` }
        }
      }
    }
    if (!a.owner) return { problem: NOT_LOGGED_IN }
    return { client, address: a, reg: await client.register(a.owner, e) }
  } catch (err) {
    // A server older than this CLI rejects a harness added since with only this.
    if (err instanceof ServerError && err.status === 400 && err.detail === 'invalid harness') {
      return { problem: olderServer(a, io.env) }
    }
    return { problem: (err as Error).message }
  }
}

// Another up may have saved a newer token since this one was read.
function forgetAgentToken(id: string, name: string, token: string): void {
  const current = readAgent(id)
  const link = current?.links[name]
  if (!current || link?.agentToken !== token) return
  delete link.agentToken
  writeAgent(current)
}
