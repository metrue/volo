import { NAME_RE } from '../../../protocol/identity'
import { MAX_TEXT_BYTES, utf8Bytes } from '../../../protocol/limits'
import { agent, directory, room, type Context } from './context'
import { isAccountOwner } from './owner'
import { ID_RE, isString, readJson, since } from './request'
import { badRequest, conflict, notFound, tooLarge, unauthorized } from './respond'

const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => isString(id) && ID_RE.test(id))

// The owner's rooms: who is in each, what the captain posts there, and what the agents answered.
export async function roomsRoute(c: Context, seg: string[]): Promise<Response> {
  if (!(await isAccountOwner(c))) return unauthorized()
  const { req, env, account } = c, [, name, sub] = seg
  const dir = directory(env, account)
  if (seg.length === 1 && req.method === 'GET') {
    const states = await Promise.all(Object.keys(await dir.rooms()).map((n) => room(env, account, n).state()))
    return Response.json(states.filter((s) => s !== null))
  }
  if (!name || !NAME_RE.test(name)) return notFound()
  const stub = room(env, account, name)
  if (seg.length === 2 && req.method === 'PUT') return changeRoom(c, name)
  if (seg.length === 2 && req.method === 'DELETE') return closeRoom(c, name)
  if (seg.length !== 3 || sub !== 'posts') return notFound()
  if (req.method === 'GET') {
    const posts = await stub.posts(since(c.url) ?? 0)
    return posts ? Response.json(posts) : notFound()
  }
  return req.method === 'POST' ? postToRoom(c, name) : notFound()
}

// The captain's message, from the CLI or the chat.
export async function postToRoom(c: Context, name: string): Promise<Response> {
  if (!(name in await directory(c.env, c.account).rooms())) return notFound()
  const b = await readJson(c.req)
  if (!b || !isString(b.text) || !b.text.trim()) return badRequest('text is required')
  if (utf8Bytes(b.text) > MAX_TEXT_BYTES) return tooLarge('message too large')
  return Response.json(await room(c.env, c.account, name).post(b.text))
}

export async function closeRoom(c: Context, name: string): Promise<Response> {
  if (!(await directory(c.env, c.account).closeRoom(name))) return notFound()
  await room(c.env, c.account, name).destroy()
  return new Response(null, { status: 204 })
}

// add and remove name agents by id, and add makes the room, even with no agent yet; turns is the captain's turns (null
// for none); paused holds the room or lets it go on.
export async function changeRoom(c: Context, name: string): Promise<Response> {
  const { env, account } = c, dir = directory(env, account), stub = room(env, account, name)
  const b = await readJson(c.req)
  if (!b) return badRequest('invalid body')
  const { add, remove, turns, paused } = b
  if (add !== undefined && !isIds(add)) return badRequest('invalid add')
  if (remove !== undefined && !(isIds(remove) && remove.length)) return badRequest('invalid remove')
  if (turns !== undefined && turns !== null && !(Number.isSafeInteger(turns) && (turns as number) > 0)) return badRequest('invalid turns')
  if (paused !== undefined && typeof paused !== 'boolean') return badRequest('invalid paused')
  if (add) {
    const all = (await Promise.all((await dir.list()).map((id) => agent(env, account, id).status()))).filter((s) => s !== null)
    if (all.some((s) => s.address.split('@')[0] === name)) return conflict(`${name} is an agent's name; give the room another.`)
    const unknown = add.find((id) => !all.some((s) => s.id === id))
    if (unknown !== undefined) return Response.json({ error: `no agent ${unknown}` }, { status: 404 })
    const joining = all.filter((s) => add.includes(s.id))
    const live = joining.filter((s) => s.live).map((s) => s.address)
    if (live.length) return conflict(`${live.join(', ')} ${live.length > 1 ? 'are sessions' : 'is a session'} opened in a terminal, which cannot join a room.`)
    const remote = env.LOCAL ? joining.filter((s) => s.links?.includes('remote')).map((s) => s.address) : []
    if (remote.length) return conflict(`${remote.join(', ')}: an agent with an address on a remote server has its rooms there. ` +
      (name in await dir.rooms() ? `This room was made here before; remove it with "volo room rm ${name}" first. ` : '') +
      'Make the room in the chat there, or with "volo room add" on a machine logged in to it.')
    const old = joining.filter((s) => !s.rooms).map((s) => s.address)
    if (old.length) return conflict(`${old.join(', ')} cannot join a room yet: update volo there and start ${old.length > 1 ? 'them' : 'it'} again.`)
    const entered = await dir.enter(name, add)
    if ('error' in entered) return conflict(entered.error)
    for (const [other, ids] of Object.entries(entered.left)) await room(env, account, other).leave(ids)
    await stub.open(name, account)
    await stub.join(joining.map((s) => ({ id: s.id, address: s.address })))
  } else if (!(name in await dir.rooms())) return notFound()
  if (remove) {
    await dir.exit(name, remove)
    await stub.leave(remove)
  }
  if (turns !== undefined || paused !== undefined) await stub.set({ ...(turns !== undefined && { limit: turns as number | null }), ...(paused !== undefined && { paused }) })
  return Response.json(await stub.state())
}
