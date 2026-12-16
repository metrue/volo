import { agentIdentity } from '../../../protocol/identity'
import { PROTOCOL } from '../../../protocol/version'
import { safeEqualHex, sha256Hex } from '../secrets'
import { extension } from '../extension'
import { agent, directory, room, type Context } from './context'
import { bearerToken, ID_RE, readJson, isString, parseRunning, since, waitMs } from './request'
import { badRequest, conflict, notFound, unauthorized } from './respond'
import { sendMessage } from './send'

export async function isOwner(header: string | null, ownerToken: string | undefined): Promise<boolean> {
  const token = bearerToken(header)
  if (!ownerToken || !token) return false
  const [a, b] = await Promise.all([sha256Hex(token), sha256Hex(ownerToken)])
  return safeEqualHex(a, b)
}

// The single owner holds OWNER_TOKEN, unless the extension knows the account's owner another way.
export const isAccountOwner = (c: Context): Promise<boolean> =>
  extension().isOwner?.(c) ?? isOwner(c.req.headers.get('Authorization'), c.env.OWNER_TOKEN)

export async function ownerRoute(c: Context, seg: string[]): Promise<Response> {
  const { req, env, account } = c
  if (!(await isAccountOwner(c))) return unauthorized()
  const [, id, sub, mid] = seg
  if (seg.length === 1 && req.method === 'POST') return createAgent(c)
  if (seg.length === 1 && req.method === 'GET') {
    const ids = await directory(env, account).list()
    const all = await Promise.all(ids.map((i) => agent(env, account, i).status()))
    return Response.json(all.filter((s) => s !== null))
  }
  if (!id || !ID_RE.test(id)) return notFound()
  if (seg.length === 2 && req.method === 'DELETE') {
    await agent(env, account, id).destroy()
    const was = await directory(env, account).remove(id)
    if (was) await room(env, account, was).leave([id])
    return new Response(null, { status: 204 })
  }
  if (seg.length === 3 && sub === 'rotate' && req.method === 'POST') {
    const r = await agent(env, account, id).rotate()
    return r ? Response.json({ url: `${c.url.origin}/a/${id}/${r.linkKey}` }) : notFound()
  }
  if (seg.length === 3 && sub === 'messages' && req.method === 'POST')
    return sendMessage(c, id, 'cli', (m) => m, (m) => `${c.url.origin}/agents/${id}/messages/${m}`)
  if (seg.length === 4 && sub === 'messages' && req.method === 'GET') {
    const m = await agent(env, account, id).getMessage(mid, waitMs(c.url, env), since(c.url))
    return m ? Response.json(m) : notFound()
  }
  return notFound()
}

async function createAgent(c: Context): Promise<Response> {
  const b = await readJson(c.req)
  if (!b || !isString(b.name) || !isString(b.machine)) return badRequest('name and machine are required')
  const run = parseRunning(b)
  if (run instanceof Response) return run
  const identity = agentIdentity(b.name, b.machine)
  if ('error' in identity) return badRequest(identity.error)
  if (b.name.toLowerCase() in await directory(c.env, c.account).rooms()) return conflict('a room has this name')
  const listed = await directory(c.env, c.account).admit(identity.id)
  const r = await agent(c.env, c.account, identity.id).register({ ...identity, ...run }, c.account)
  if ('conflict' in r) {
    if (listed === 'new') await directory(c.env, c.account).remove(identity.id)
    return Response.json({ error: 'id conflict' }, { status: 409 })
  }
  const url = r.linkKey === undefined ? undefined : `${c.url.origin}/a/${identity.id}/${r.linkKey}`
  return Response.json({ ...identity, agentToken: r.agentToken, url, protocol: PROTOCOL, ...(run.live && { live: true }) })
}

export async function issueSignin(c: Context): Promise<Response> {
  if (!(await isAccountOwner(c))) return unauthorized()
  return Response.json({ url: `${c.url.origin}/signin/${await directory(c.env, c.account).issueSignin()}` })
}
