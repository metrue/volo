import type { Message } from '../../../protocol/types'
import type { Source } from '../agent/agent'
import { extension } from '../extension'
import { agent, type Context } from './context'
import { readSend, waitMs, type Send } from './request'
import { notFound, overLimit } from './respond'

// Owners, agent pages and the chat send the same way; each sees the message its own way.
export async function sendMessage(c: Context, id: string, from: Source, view: (m: Message) => object, statusUrl?: (mid: string) => string): Promise<Response> {
  const send = await readSend(c.req)
  if (send instanceof Response) return send
  const bytes = fileBytes(send)
  const limited = await overPlan(c, 1, bytes)
  if (limited) return limited
  const r = await queue(c, id, send, from)
  if (!r.ok) {
    await refund(c, 1, bytes)
    if (r.status === 404) return notFound()
    const headers = r.retryAfter === undefined ? undefined : { 'Retry-After': String(r.retryAfter) }
    return Response.json({ error: r.error }, { status: r.status, headers })
  }
  const wait = waitMs(c.url, c.env)
  const settled = wait > 0 ? await agent(c.env, c.account, id).getMessage(r.message.id, wait) : null
  if (settled && (settled.status === 'done' || settled.status === 'failed')) return Response.json(view(settled))
  return Response.json({ ...view(r.message), ...(statusUrl && { statusUrl: statusUrl(r.message.id) }) }, { status: 202 })
}

// One file in memory at a time, besides the request's own: five of 10 MB, twice over, come close to a Worker's 128 MB,
// and in one call they would pass the 32 MiB a Durable Object call may carry.
async function queue(c: Context, id: string, { text, files }: Send, from: Source) {
  const stub = agent(c.env, c.account, id)
  if (!files.length) return stub.enqueue(text, from)
  const mid = crypto.randomUUID()
  for (const [n, f] of files.entries()) await stub.putFile(mid, n, await f.file.arrayBuffer())
  return stub.enqueue(text, from, { id: mid, files: files.map((f) => f.info) })
}

const fileBytes = (send: Send) => send.files.reduce((sum, f) => sum + f.info.size, 0)

// Where the extension limits what an account sends, a send over the limit is refused before any file is stored; so is
// a turn copied from a terminal.
export async function overPlan(c: Context, n: number, bytes = 0, terminal = 0): Promise<Response | null> {
  const limited = await extension().spend?.(c.env, c.account, n, bytes, terminal)
  return limited ? overLimit(limited) : null
}

const refund = (c: Context, n: number, bytes = 0) => n ? overPlan(c, -n, -bytes) : null
