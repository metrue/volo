import { extension } from '../extension'
import { chatBuild, chatPage } from '../pages/chat'
import { signinPage } from '../pages/signin'
import { RELOAD } from '../pages/live'
import { NAME_RE } from '../../../protocol/identity'
import { agent, directory, room, type Context } from './context'
import { isAccountOwner } from './owner'
import { DEVICE_RE, pushOn } from '../push'
import { bearerToken, ID_RE, readJson, SESSION_MS, sessionOf } from './request'
import { badRequest, conflict, cookie, forbidden, notFound, PAGE_HEADERS, refuse, seeOther, unauthorized, withoutStderr } from './respond'
import { changeRoom, closeRoom, postToRoom } from './rooms'
import { sendMessage } from './send'

// This browser's session, while it is valid.
async function signedIn(c: Context): Promise<string | undefined> {
  const session = sessionOf(c.req)
  return session && await directory(c.env, c.account).acceptsSession(session) ? session : undefined
}

export async function homeRoute(c: Context): Promise<Response> {
  return new Response(await signedIn(c) ? chatPage() : extension().signin?.(c.env) ?? signinPage(), { headers: PAGE_HEADERS })
}

// GET /signin/<code>: a code from "volo chat" signs this browser in. A used or expired one leads to / all the same,
// where a browser that is already signed in still sees the chat.
export async function signinRoute(c: Context, code: string): Promise<Response> {
  const session = await directory(c.env, c.account).redeem(code)
  return seeOther('/', session === null ? undefined : cookie(c.url, session, SESSION_MS / 1000))
}

// The owner allows or denies a permission prompt the agent's session waits on.
async function decide(c: Context, id: string, ask: string): Promise<Response> {
  const allow = (await readJson(c.req))?.allow
  if (typeof allow !== 'boolean') return badRequest('allow must be true or false')
  return await agent(c.env, c.account, id).decide(ask, allow) ? new Response(null, { status: 204 }) : conflict('this prompt is no longer open')
}

export async function chatRoute(c: Context, seg: string[]): Promise<Response> {
  const [, sub, id, action, mid, part, n] = seg
  const { method } = c.req, upgrade = c.req.headers.get('Upgrade') === 'websocket'
  // An app sends the owner's token, which no page of another site can, and has no page to reload.
  const app = bearerToken(c.req.headers.get('Authorization')) !== ''
  // The session cookie goes with any request to this host, so whatever acts on it must come from the chat itself.
  if (!app && (method !== 'GET' || upgrade) && c.req.headers.get('Origin') !== c.url.origin) return forbidden()
  // A chat of another build is told the current one without waking the directory, which checks who asks itself.
  if (seg.length === 2 && sub === 'feed' && method === 'GET' && upgrade)
    return app || c.url.searchParams.get('build') === chatBuild() ? directory(c.env, c.account).fetch(c.req) : refuse(RELOAD, chatBuild())
  const session = app ? undefined : await signedIn(c)
  if (!(app ? await isAccountOwner(c) : session)) return unauthorized()
  // The chat reads here why its socket failed; a chat page from before the socket reloads on the build.
  if (seg.length === 2 && sub === 'feed' && method === 'GET') return new Response(null, { status: 204, headers: { 'X-Volo-Build': chatBuild() } })
  if (seg.length === 4 && sub === 'workers' && action === 'feed' && method === 'GET') return ID_RE.test(id) ? agent(c.env, c.account, id).fetch(c.req) : notFound()
  if (seg.length === 4 && sub === 'rooms' && NAME_RE.test(id)) {
    if (action === 'feed' && method === 'GET') return room(c.env, c.account, id).fetch(c.req)
    if (action === 'posts' && method === 'POST') return postToRoom(c, id)
  }
  if (seg.length === 3 && sub === 'rooms' && NAME_RE.test(id)) {
    if (method === 'PUT') return changeRoom(c, id)
    if (method === 'DELETE') return closeRoom(c, id)
  }
  if (seg.length === 7 && sub === 'workers' && action === 'messages' && part === 'files' && method === 'GET')
    return ID_RE.test(id) ? agent(c.env, c.account, id).file(mid, Number(n)) as Promise<Response> : notFound()
  if (seg.length === 4 && sub === 'workers' && action === 'messages' && method === 'POST') return ID_RE.test(id) ? sendMessage(c, id, 'chat', withoutStderr) : notFound()
  if (seg.length === 5 && sub === 'workers' && action === 'asks' && method === 'POST') return ID_RE.test(id) ? decide(c, id, mid) : notFound()
  // The app's device, to notify when a message settles: only on a server that holds Apple's key.
  if (seg.length === 3 && sub === 'devices' && (method === 'PUT' || method === 'DELETE')) {
    if (!pushOn(c.env) || !DEVICE_RE.test(id)) return notFound()
    if (method === 'DELETE') await directory(c.env, c.account).delist(id)
    else await directory(c.env, c.account).enlist(id, { sandbox: (await readJson(c.req))?.sandbox === true, relay: c.url.origin })
    return new Response(null, { status: 204 })
  }
  if (session && seg.length === 2 && sub === 'signout' && method === 'POST') {
    await directory(c.env, c.account).endSession(session)
    return new Response(null, { status: 204, headers: { 'Set-Cookie': cookie(c.url, '', 0) } })
  }
  return notFound()
}
