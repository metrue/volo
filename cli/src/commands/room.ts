import { NAME_RE } from '../protocol/identity.js'
import { duration, iso } from '../protocol/time.js'
import type { RoomState } from '../protocol/types.js'
import { notFound, ServerError } from '../servers/client.js'
import { serverName } from '../state/login.js'
import { loggedIn, olderServer, parseOptions, printJson, Refusal, servers, UsageError, type Io, type OwnedServer } from './command.js'

const where = (r: OwnedServer, io: Io) => (r.name === 'local' ? 'on this machine' : `on ${serverName(r.url, io.env)}`)

// A server from before rooms knows no such route.
async function roomsOn(r: OwnedServer, io: Io): Promise<RoomState[]> {
  try { return await r.client.rooms(r.owner) } catch (e) {
    if (notFound(e)) throw new Refusal(olderServer(r, io.env))
    throw e
  }
}

// The server that holds the room: the local one first.
export async function roomAt(io: Io, name: string): Promise<{ server: OwnedServer; state: RoomState }> {
  for (const server of await servers(io)) {
    const state = (await roomsOn(server, io)).find((s) => s.name === name)
    if (state) return { server, state }
  }
  throw new Refusal(`There is no room ${name}; "volo room" lists them, and "volo room add ${name} <agent>..." makes it.`)
}

const NAMED = /^[a-z0-9-]+(@[a-z0-9-]+)?$/i
// "api" names the agent api@<machine> when only one machine has it; "api@air" names it exactly.
type Named = { id: string; address: string }
function resolve<T extends Named>(named: string[], agents: T[]): T[] | { unknown: string } {
  const out: T[] = []
  for (const raw of named) {
    const tag = raw.toLowerCase()
    const found = agents.filter((a) => a.address === tag || (!tag.includes('@') && a.address.split('@')[0] === tag))
    if (!found.length) return { unknown: raw }
    if (found.length > 1) throw new Refusal(`${raw} is ${found.map((a) => a.address).join(' and ')}; use the full address.`)
    out.push(found[0])
  }
  return out
}

export function status(s: RoomState): string {
  if (s.paused === 'captain') return 'paused'
  if (s.paused === 'turns') return `paused after ${s.limit} turns`
  if (s.paused === 'plan') return 'paused: the day\'s messages are used up'
  return s.quiet ? 'quiet' : 'working'
}

const describe = (s: RoomState, now: number) => [
  `${s.name}  ${status(s)}  ${s.turns} of ${s.limit ?? 'any number of'} turns`,
  ...s.agents.map((a) => `  ${a.address}${a.working ? `  working ${duration(now - a.working)}` : a.waiting ? `  has a turn waiting${a.busy ? ' behind a message of its own' : ''}`
    : a.offline ? '  offline: takes its turn when it is back' : ''}${a.failed !== undefined ? `  last turn failed: ${a.failed}` : ''}`),
  ...(s.agents.length ? [] : ['  no agents']),
].join('\n')

async function list(io: Io, json: boolean): Promise<number> {
  const found = await servers(io)
  const all = await Promise.all(found.map(async (r) => ({ r, rooms: await roomsOn(r, io) })))
  if (json) {
    printJson(io, all.flatMap(({ r, rooms }) => rooms.map((s) => ({ name: s.name, on: r.name, status: status(s), turns: s.turns, limit: s.limit,
      agents: s.agents.map((a) => ({ ...a, working: iso(a.working) })) }))))
    return 0
  }
  if (!all.some((x) => x.rooms.length)) {
    io.stdout('No rooms yet; make one with "volo room add <room> <agent>...".\n')
    return 0
  }
  const now = Date.now()
  for (const { r, rooms } of all) {
    if (!rooms.length) continue
    if (found.length > 1) io.stdout(`${where(r, io)}:\n`)
    io.stdout(`${rooms.map((s) => describe(s, now)).join('\n')}\n`)
  }
  return 0
}

// A room is made on the server named, or on the first login when this machine is logged in, so it is guided from
// anywhere, and on this machine's otherwise. One that exists stays where it is, and an agent in a room on another server
// is not moved into a second.
async function add(io: Io, name: string, named: string[], on?: string): Promise<number> {
  if (!named.length) throw new UsageError('room add takes the room, then the agents to move into it')
  const to = on === undefined ? undefined : loggedIn(on, io).name
  const held = await Promise.all((await servers(io)).map(async (server) => ({ server, rooms: await roomsOn(server, io) })))
  const home = held.find((h) => h.rooms.some((s) => s.name === name))
  const chosen = held.find((h) => h.server.name === to)
  if (home && chosen && home !== chosen) throw new Refusal(`The room ${name} is ${where(home.server, io)}, and a room stays on its server.`)
  const { server } = home ?? chosen ?? held.find((h) => h.server.name !== 'local') ?? held[0]
  const agents = resolve(named, await server.client.list(server.owner))
  if ('unknown' in agents) {
    throw new Refusal(`${agents.unknown} has no address ${where(server, io)}, where the room ${home ? 'is' : 'is made'}; "volo ls -l" shows each ` +
      `agent's addresses${server.name === 'local' ? '' : `, and "volo up <harness command> --server ${server.name}" in its folder gives it one there`}.`)
  }
  for (const other of held) for (const s of other.server === server ? [] : other.rooms) {
    const taken = s.agents.find((a) => agents.some((x) => x.id === a.id))
    if (taken) throw new Refusal(`${taken.address} is in the room ${s.name} ${where(other.server, io)}, and an agent is in one room at a time; ` +
      `take it out with: volo room rm ${s.name} ${taken.address}`)
  }
  try {
    const state = await server.client.changeRoom(server.owner, name, { add: agents.map((a) => a.id) })
    io.stdout(`${describe(state, Date.now())}\nThe room is ${where(server, io)}. Write to it with: volo send ${name} "<text>"\n`)
    return 0
  } catch (e) {
    if (e instanceof ServerError && e.status === 409 && e.detail) throw new Refusal(e.detail)
    throw e
  }
}

async function rm(io: Io, name: string, named: string[]): Promise<number> {
  const { server, state } = await roomAt(io, name)
  if (!named.length) {
    await server.client.closeRoom(server.owner, name)
    io.stdout(`Removed the room ${name} and its conversation; its agents stay.\n`)
    return 0
  }
  const agents = resolve(named, state.agents)
  if ('unknown' in agents) throw new Refusal(`${agents.unknown} is not in ${name}.`)
  io.stdout(`${describe(await server.client.changeRoom(server.owner, name, { remove: agents.map((a) => a.id) }), Date.now())}\n`)
  return 0
}

async function change(io: Io, name: string, what: { turns?: number | null; paused?: boolean }): Promise<number> {
  const { server } = await roomAt(io, name)
  io.stdout(`${describe(await server.client.changeRoom(server.owner, name, what), Date.now())}\n`)
  return 0
}

export async function room(argv: string[], io: Io): Promise<number> {
  const { values, positionals: [verb, name, ...rest] } = parseOptions(argv, { json: { type: 'boolean' }, server: { type: 'string' } }, true)
  if (verb === undefined) return list(io, values.json === true)
  if (!['add', 'rm', 'pause', 'resume', 'turns'].includes(verb)) throw new UsageError(`room has no "${verb}"`)
  if (!name || !NAME_RE.test(name)) throw new UsageError('a room\'s name is 1-31 characters of a-z, 0-9 and -, starting with a letter or digit')
  if (rest.some((a) => !NAMED.test(a)) && verb !== 'turns') throw new UsageError('agents are named like api or api@machine')
  if (values.server !== undefined && verb !== 'add') throw new UsageError('--server says where "room add" makes a room')
  if (verb === 'add') return add(io, name, rest, values.server)
  if (verb === 'rm') return rm(io, name, rest)
  if (verb === 'turns') {
    const turns = rest[0] === 'none' ? null : Number(rest[0])
    if (rest.length !== 1 || (turns !== null && !(Number.isSafeInteger(turns) && turns > 0))) throw new UsageError('room turns takes a number, or none')
    return change(io, name, { turns })
  }
  if (rest.length) throw new UsageError(`room ${verb} takes the room only`)
  return change(io, name, { paused: verb === 'pause' })
}
