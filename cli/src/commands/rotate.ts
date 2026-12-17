import { agentId, labelled, onEvery, UsageError, type Io } from './command.js'

export async function rotate([address, ...extra]: string[], io: Io): Promise<number> {
  const id = agentId(address)
  if (extra.length) throw new UsageError('rotate takes one address')
  const unanswered = await onEvery(io, (r) => r.client.rotate(r.owner, id), (r, { url }, width) => io.stdout(labelled(r.name, url, width)), id)
  return unanswered.length ? 1 : 0
}
