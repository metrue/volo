import { ServerError, type ServerClient } from '../servers/client.js'
import { readAgent, writeAgent, type AgentState } from '../state/agents.js'
import { loginCommand, remoteLogin } from '../state/login.js'
import type { Link } from '../worker/worker.js'
import type { LinkName } from '../protocol/types.js'
import { PROTOCOL } from '../protocol/version.js'
import { localServer, newClient, olderServer, Refusal, type Io } from './command.js'

const NOT_LOGGED_IN = 'Not logged in. Run "volo login" first.'

type Enrolment = Parameters<ServerClient['register']>[1]
type Registration = Awaited<ReturnType<ServerClient['register']>>
type Address = { name: LinkName; relay: string; agentToken?: string; owner?: string }
type Enrolled = { client: ServerClient; reg: Registration; address: Address; unreachable?: string }
type Problem = [LinkName, string]

// Enrols the agent with the local server and with the remote one it was registered with or is logged in to, both at
// once: the local server may first have to start. Each is told of both addresses, the local one even if it then fails.
export async function enrol(io: Io, saved: AgentState | undefined, e: Enrolment): Promise<{ enrolled: Enrolled[]; problems: Problem[] }> {
  const login = remoteLogin(io.env)
  const savedRemote = saved?.links.remote
  const remoteServer = savedRemote?.agentToken ? savedRemote.relay : login?.relay
  const remote: Address | undefined = remoteServer ? { name: 'remote', relay: remoteServer, agentToken: savedRemote?.agentToken,
    owner: login?.relay === remoteServer ? login.ownerToken : undefined } : undefined
  const enrolment: Enrolment = { ...e, links: remote ? ['local', 'remote'] : ['local'] }
  const at = (a: Address) => enrolAt(io, saved, a, enrolment).then((r) => ({ name: a.name, r }))
  const local = async () => {
    const l = await localServer(io, true)
    return 'problem' in l ? { name: 'local' as const, r: l }
      : at({ name: 'local', relay: l.relay, agentToken: saved?.links.local?.agentToken, owner: l.ownerToken })
  }
  const enrolled: Enrolled[] = [], problems: Problem[] = []
  for (const { name, r } of await Promise.all([local(), ...remote ? [at(remote)] : []])) {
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
      io.stderr(`${e.address.relay} is unreachable (${e.unreachable}); the ${e.address.name} address is served once it answers.\n`)
    } else if (e.reg.protocol !== PROTOCOL || (live && !e.reg.live)) {
      older.push([e.address.name, olderServer(e.address, io.env)])
      return false
    }
    return true
  })
  return { served, problems: [...problems, ...older] }
}

// No remote problem means there was no remote server to try: the owner is not logged in to one.
export const unserved = (problems: Problem[]) =>
  new Refusal([...problems.map(([, p]) => p), ...(problems.some(([name]) => name === 'remote') ? [] : [NOT_LOGGED_IN])].join('\n'))

export function links(io: Io, served: Enrolled[]): Link[] {
  const revive = async () => {
    const r = await localServer(io, true)
    if ('problem' in r) io.stderr(`The local server did not come back: ${r.problem}\n`)
  }
  return served.map((e) => ({ name: e.address.name, client: e.client, agentToken: e.reg.agentToken,
    ...(e.address.name === 'local' ? { revive } : {}) }))
}

// Boots with the saved agent token, or registers with the server's owner token. A server that cannot be reached keeps the
// saved token, so the worker serves that address as soon as the server answers.
async function enrolAt(io: Io, saved: AgentState | undefined, a: Address, e: Enrolment): Promise<Enrolled | { problem: string }> {
  const client = newClient(io, a.relay)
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
            `The owner must run "${loginCommand(a.relay, io.env)}" and then "volo up" again.` }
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
function forgetAgentToken(id: string, name: LinkName, token: string): void {
  const current = readAgent(id)
  const link = current?.links[name]
  if (!current || link?.agentToken !== token) return
  delete link.agentToken
  writeAgent(current)
}
