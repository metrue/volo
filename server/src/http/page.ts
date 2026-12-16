import { PAGE_BUILD, page } from '../pages/agent'
import { RELOAD } from '../pages/live'
import { agent, type Context } from './context'
import { ID_RE, since, waitMs } from './request'
import { notFound, PAGE_HEADERS, refuse, withoutStderr } from './respond'
import { sendMessage } from './send'

export async function pageRoute(c: Context, seg: string[]): Promise<Response> {
  const [, id, key, sub, mid, part, n] = seg
  if (!id || !ID_RE.test(id) || !key) return notFound()
  const stub = agent(c.env, c.account, id)
  // A page of another build is told the current one without waking the agent, which checks the key itself.
  if (seg.length === 4 && sub === 'feed' && c.req.method === 'GET')
    return c.url.searchParams.get('build') === PAGE_BUILD ? stub.fetch(c.req) : refuse(RELOAD, PAGE_BUILD)
  if (!(await stub.accepts('link', key))) return notFound()
  const { method } = c.req
  if (seg.length === 3 && method === 'GET') {
    const status = await stub.status()
    return status ? new Response(page(status.address), { headers: PAGE_HEADERS }) : notFound()
  }
  if (seg.length === 3 && method === 'POST')
    return sendMessage(c, id, 'page', withoutStderr, (m) => `${c.url.origin}${c.url.pathname}/messages/${m}`)
  // The page reads here why its socket failed (this answer, or the 503 or 404 before it); a page from before the
  // socket reloads into the current one on the build.
  if (seg.length === 4 && sub === 'messages' && method === 'GET') return new Response(null, { status: 204, headers: { 'X-Volo-Build': PAGE_BUILD } })
  if (seg.length === 5 && sub === 'messages' && method === 'GET') {
    const m = await stub.getMessage(mid, waitMs(c.url, c.env), since(c.url))
    return m ? Response.json(withoutStderr(m)) : notFound()
  }
  if (seg.length === 7 && sub === 'messages' && part === 'files' && method === 'GET') return stub.file(mid, Number(n))
  return notFound()
}
