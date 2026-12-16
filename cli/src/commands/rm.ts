import { removeAgent } from '../state/agents.js'
import { agentId, onEvery, UsageError, type Io } from './command.js'
import { downFor } from './down.js'

export async function rm([address, ...extra]: string[], io: Io): Promise<number> {
  const id = agentId(address)
  if (extra.length) throw new UsageError('rm takes one address')
  await downFor(id, io)
  if ((await onEvery(io, (r) => r.client.remove(r.owner, id), () => {}, id)).length) {
    io.stderr(`Run "volo rm ${address}" again once it answers.\n`)
    return 1
  }
  removeAgent(id)
  io.stdout(`Removed ${address}\n`)
  return 0
}
