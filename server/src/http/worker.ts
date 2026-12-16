import { PROTOCOL } from '../../../protocol/version'
import { agent, type Context } from './context'
import { bearerToken, ID_RE, parseCopy, parseReply, readJson, parseRunning } from './request'
import { badRequest, notFound, unauthorized } from './respond'
import { overPlan } from './send'

export async function workerRoute(c: Context, seg: string[]): Promise<Response> {
  const [, id, sub, mid, action, n] = seg
  if (!id || !ID_RE.test(id)) return notFound()
  const stub = agent(c.env, c.account, id)
  // The agent checks a socket's token itself: one call to it per connect.
  if (seg.length === 3 && sub === 'connect' && c.req.method === 'GET') return stub.fetch(c.req)
  const token = bearerToken(c.req.headers.get('Authorization'))
  if (!token || !(await stub.accepts('agent', token))) return unauthorized()
  if (seg.length === 3 && sub === 'boot' && c.req.method === 'POST') {
    const body = await readJson(c.req)
    const run = parseRunning(body)
    if (run instanceof Response) return run
    const r = await stub.boot(token, run)
    return r ? Response.json({ ...r, protocol: PROTOCOL, ...(run.live && { live: true }) }) : unauthorized()
  }
  if (seg.length === 3 && sub === 'copies' && c.req.method === 'POST') {
    const body = parseCopy(await readJson(c.req))
    if (!body) return badRequest('invalid copy')
    // A turn typed in the terminal counts against the plan once, when its copy is new.
    const typed = body.origin === 'terminal'
    const limited = typed ? await overPlan(c, 0, 0, 1) : null
    if (limited) return limited
    const r = await stub.copy(body)
    if (typed && !(r.ok && r.created)) await overPlan(c, 0, 0, -1)
    return r.ok ? Response.json(r.message) : Response.json({ error: r.error }, { status: r.status })
  }
  if (seg.length === 5 && sub === 'messages' && action === 'reply' && c.req.method === 'POST') {
    const body = parseReply(await readJson(c.req))
    if (!body) return badRequest('invalid reply')
    const m = await stub.reply(mid, body)
    return m ? Response.json(m) : notFound()
  }
  if (seg.length === 6 && sub === 'messages' && action === 'files' && c.req.method === 'GET') return stub.file(mid, Number(n))
  return notFound()
}
