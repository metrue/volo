import { notFound } from '../servers/client.js'
import { otherServers, readAgent, removeAgent, removeLink } from '../state/agents.js'
import { serverName } from '../state/login.js'
import { agentId, loggedIn, onEvery, parseOptions, Refusal, UsageError, type Io } from './command.js'
import { downFor } from './down.js'

export async function rm(argv: string[], io: Io): Promise<number> {
  const { values, positionals: [address, ...extra] } = parseOptions(argv, { server: { type: 'string' } }, true)
  const id = agentId(address)
  if (extra.length) throw new UsageError('rm takes one address')
  if (values.server !== undefined) return leave(io, id, address!, values.server)
  await downFor(id, io)
  // An agent on no server, only on its other channels, is this machine's alone.
  const saved = readAgent(id), onServers = !saved || Object.keys(saved.links).length > 0
  if (onServers && (await onEvery(io, (r) => r.client.remove(r.owner, id), () => {}, id)).length) {
    io.stderr(`Run "volo rm ${address}" again once it answers.\n`)
    return 1
  }
  removeAgent(id)
  io.stdout(`Removed ${address}\n`)
  return 0
}

// Deletes the agent on one server. Its worker serves every server it started with, so it is stopped first; and a
// logged-in machine's agent is on a server beside the local one, so its last is not left this way.
async function leave(io: Io, id: string, address: string, named: string): Promise<number> {
  const server = loggedIn(named, io), on = serverName(server.url, io.env)
  const saved = readAgent(id)
  if (!saved) throw new Refusal(`${address} is not an agent of this machine; run this where it runs.`)
  if (!saved.links[server.name]) throw new Refusal(`${address} is not on ${on}; "volo ls ${address}" shows its servers.`)
  if (otherServers(saved).length === 1) {
    throw new Refusal(`${on} is the only server ${address} is on beside this machine. Put it on another first, with ` +
      `"volo up <harness command> --server <server>" in its folder, or remove it everywhere with "volo rm ${address}".`)
  }
  await downFor(id, io)
  await server.client.remove(server.owner, id).catch((e) => { if (!notFound(e)) throw e })
  removeLink(saved, server.name)
  io.stdout(`Removed ${address} from ${on}; "volo up" in ${saved.cwd ?? 'its folder'} starts it again on its other servers.\n`)
  return 0
}
