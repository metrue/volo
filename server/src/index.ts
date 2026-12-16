import { chatRoute, homeRoute, signinRoute } from './http/chat'
import { pageRoute } from './http/page'
import { extension } from './extension'
import type { Env } from './http/context'
import { issueSignin, ownerRoute } from './http/owner'
import { logError, notFound } from './http/respond'
import { workerRoute } from './http/worker'
import { roomsRoute } from './http/rooms'
import { bearerOrSession, bearerToken, sessionOf } from './http/request'
import { socketToken } from './agent/sockets'

// Cloudflare and the local server keep each object's data under the class name it is exported as, so these names stay.
export { Agent as AgentDO } from './agent/agent'
export { Directory as DirectoryDO } from './directory'
export { Room as RoomDO } from './room'

// The CLI's build passes its own version (cli/scripts/bundle-server.mjs); a server run from source is "dev".
declare const VOLO_VERSION: string | undefined
const VERSION = typeof VOLO_VERSION === 'string' ? VOLO_VERSION : 'dev'

// Cloudflare fails every Durable Object call once the account's daily free allowance is spent, until 00:00 UTC.
const isOverFreeTier = (e: unknown) => e instanceof Error && e.message.includes('in Durable Objects free tier')

function overFreeTier(now: Date): Response {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
  return Response.json({ error: 'The server is over its Cloudflare free-tier limit until 00:00 UTC' },
    { status: 503, headers: { 'Retry-After': String(Math.ceil((midnight - now.getTime()) / 1000)) } })
}

// The credential a request carries, wherever its route keeps it.
function credentialOf(req: Request, seg: string[]): string {
  if (seg[0] === 'a') return seg[2] ?? ''
  if (seg[0] === 'signin' && seg[1]) return seg[1]
  if (seg[0] === '') return sessionOf(req) ?? ''
  if (seg[0] === 'd') return bearerOrSession(req)
  if (seg[0] === 'agents' && seg[2] === 'connect') return socketToken(req) ?? ''
  return bearerToken(req.headers.get('Authorization'))
}

// Only the local server is plain http, and a server whose owner chose it (HTTP). Anywhere else an http address would
// carry cookies without Secure, and send GitHub sign-in back to an http callback that browsers refuse to follow.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url)
  if (url.protocol === 'http:' && !LOCAL_HOSTS.has(url.hostname) && !env.HTTP) {
    url.protocol = 'https:'
    return new Response(null, { status: 308, headers: { Location: url.href } })
  }
  const seg = url.pathname.slice(1).split('/'), ext = extension()
  const own = await ext.route?.(req, url, env, seg)
  if (own) return own
  // A script may send a link key in a header, keeping it out of the URLs it logs; the page routes read it where a URL has it.
  const headerKey = seg[0] === 'a' && bearerToken(req.headers.get('Authorization'))
  if (headerKey) seg.splice(2, 0, headerKey)
  const c = { req, url, env, account: ext.accountOf?.(env, credentialOf(req, seg)) ?? '' }
  if (url.pathname === '/' && req.method === 'GET') return homeRoute(c)
  if (seg[0] === 'signin' && seg.length === 1 && req.method === 'POST') return issueSignin(c)
  if (seg[0] === 'signin' && seg.length === 2 && seg[1] && req.method === 'GET') return signinRoute(c, seg[1])
  if (seg[0] === 'a') return pageRoute(c, seg)
  if (seg[0] === 'd') return chatRoute(c, seg)
  if (seg[0] === 'rooms') return roomsRoute(c, seg)
  if (seg[0] !== 'agents') return notFound()
  const agentOnly = seg.length >= 3 && (seg[2] === 'boot' || seg[2] === 'copies' || seg[2] === 'connect' || seg[4] === 'reply' || seg[4] === 'files')
  return agentOnly ? workerRoute(c, seg) : ownerRoute(c, seg)
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    let res: Response
    try {
      res = await route(req, env)
    } catch (e) {
      logError(e)
      res = isOverFreeTier(e) ? overFreeTier(new Date()) : Response.json({ error: 'internal' }, { status: 500 })
    }
    // A WebSocket upgrade from the agent's object carries headers that cannot change.
    if (res.status === 101) return res
    if (!res.headers.has('Cache-Control')) res.headers.set('Cache-Control', 'no-store')
    res.headers.set('Referrer-Policy', 'no-referrer')
    res.headers.set('X-Volo-Version', VERSION)
    return res
  },
}
