import type { FileInfo, Limited, Message } from '../../../protocol/types'
import { SESSION_COOKIE } from './request'

export const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'",
  // no-transform stops Cloudflare injecting its analytics beacon into the page.
  'Cache-Control': 'no-store, no-transform',
}

export const notFound = () => Response.json({ error: 'not found' }, { status: 404 })
export const unauthorized = () => Response.json({ error: 'unauthorized' }, { status: 401 })
export const forbidden = () => Response.json({ error: 'forbidden' }, { status: 403 })
export const overLimit = (limited: Limited) => Response.json(limited, { status: 403 })
export const badRequest = (error: string) => Response.json({ error }, { status: 400 })
export const conflict = (error: string) => Response.json({ error }, { status: 409 })
export const tooLarge = (error: string) => Response.json({ error }, { status: 413 })
export const badGateway = (error: string) => Response.json({ error }, { status: 502 })
export const cookie = (url: URL, value: string, maxAge: number, name = SESSION_COOKIE, path = '/') =>
  `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${url.protocol === 'https:' ? '; Secure' : ''}`
export const seeOther = (location: string, setCookie?: string) =>
  new Response(null, { status: 303, headers: { Location: location, ...(setCookie && { 'Set-Cookie': setCookie }) } })

// A file sent with a message, as the server hands it out. It is never run as a page here: an image shows inline,
// anything else downloads, and the browser may not guess another type.
export const INLINE = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
export function fileResponse(f: { info: FileInfo; bytes: Uint8Array } | null): Response {
  if (!f) return notFound()
  const inline = INLINE.includes(f.info.type)
  return new Response(f.bytes, { headers: {
    'Content-Type': inline ? f.info.type : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.info.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400',
  } })
}

export const withoutStderr = ({ stderr: _stderr, ...rest }: Message): Omit<Message, 'stderr'> => rest

// Answers a WebSocket upgrade with the client end of a socket.
export const upgrade = (client: WebSocket, protocol?: string) =>
  new Response(null, { status: 101, webSocket: client, ...(protocol && { headers: { 'Sec-WebSocket-Protocol': protocol } }) })

// A WebSocket client sees no HTTP status, so an upgrade is refused by accepting it and closing with a code.
export function refuse(code: number, reason: string, protocol?: string): Response {
  const [client, server] = Object.values(new WebSocketPair())
  server.accept()
  server.close(code, reason)
  return upgrade(client, protocol)
}

// The server's only log line: an error's name and message, never request data, so `wrangler tail` shows what failed.
export const logError = (e: unknown) => console.error(e instanceof Error ? `${e.name}: ${e.message}` : String(e))
