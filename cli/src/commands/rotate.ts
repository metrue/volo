import { agentId, onEvery, printUrl, UsageError, type Io } from './command.js'

export async function rotate([address, ...extra]: string[], io: Io): Promise<number> {
  const id = agentId(address)
  if (extra.length) throw new UsageError('rotate takes one address')
  const unanswered = await onEvery(io, (r) => r.client.rotate(r.owner, id), (r, { url }) => printUrl(io, r.name, url), id)
  return unanswered.length ? 1 : 0
}
