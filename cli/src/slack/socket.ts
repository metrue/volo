import { setTimeout as sleep } from 'node:timers/promises'
import { call, SlackError } from './api.js'
import type { SlackEvent } from './bot.js'

type Envelope = { type: string; envelope_id?: string; payload?: { event_id?: string; event?: SlackEvent } }
export type Listen = { appToken: string; fetch: typeof fetch; WebSocket: typeof WebSocket; signal: AbortSignal
  onEvent: (e: SlackEvent) => void; log: (line: string) => void; sleep?: (ms: number) => Promise<void> }

const MIN_BACKOFF_MS = 1000, MAX_BACKOFF_MS = 30_000, SEEN = 1000
// A token Slack refuses stays refused: the bot stops rather than retry it.
const REFUSED = ['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'not_allowed_token_type']

// Socket Mode: Slack pushes the bot's events over a WebSocket it asks for, so the bot needs no public URL. Each
// envelope is acknowledged at once, or Slack sends it again; an event sent again anyway is handled once. Slack closes
// the socket now and then, and it is opened again.
export async function listen(o: Listen): Promise<void> {
  const wait = o.sleep ?? ((ms: number) => sleep(ms, undefined, { signal: o.signal }).catch(() => {}))
  const seen = new Set<string>()
  let backoff = MIN_BACKOFF_MS
  while (!o.signal.aborted) {
    let greeted = false
    try {
      const { url } = await call<{ url: string }>(o.fetch, o.appToken, 'apps.connections.open')
      if (o.signal.aborted) return
      await new Promise<void>((resolve) => {
        const ws = new o.WebSocket(url)
        const stop = () => ws.close()
        o.signal.addEventListener('abort', stop, { once: true })
        ws.addEventListener('close', () => { o.signal.removeEventListener('abort', stop); resolve() })
        ws.addEventListener('message', (m) => {
          const e = (() => { try { return JSON.parse(String(m.data)) as Envelope } catch { return undefined } })()
          if (!e) return
          if (e.envelope_id) ws.send(JSON.stringify({ envelope_id: e.envelope_id }))
          if (e.type === 'hello') greeted = true
          if (e.type === 'disconnect') ws.close()
          const id = e.payload?.event_id
          if (e.type !== 'events_api' || !e.payload?.event || (id && seen.has(id))) return
          if (id) { seen.add(id); if (seen.size > SEEN) seen.delete(seen.values().next().value!) }
          o.onEvent(e.payload.event)
        })
      })
    } catch (err) {
      if (err instanceof SlackError && REFUSED.includes(err.code)) throw err
      o.log(`Slack is not reachable: ${(err as Error).message}`)
    }
    if (o.signal.aborted) return
    // A socket that worked is replaced at once, so no event waits; one that never did is tried again more slowly.
    if (greeted) { backoff = MIN_BACKOFF_MS; continue }
    await wait(backoff)
    backoff = Math.min(backoff * 2, MAX_BACKOFF_MS)
  }
}
