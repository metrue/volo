const API = 'https://slack.com/api'

export class SlackError extends Error {
  constructor(readonly code: string, method: string) { super(`Slack ${method}: ${code}`) }
}

// Slack's Web API: a POST of a form with a token, answered { ok, error? }. Every method takes a form, and not every one
// takes JSON; a value that is not text goes in as JSON.
export async function call<T>(fetcher: typeof fetch, token: string, method: string, args: Record<string, unknown> = {}): Promise<T> {
  const form = new URLSearchParams(Object.entries(args).map(([k, v]): [string, string] => [k, typeof v === 'string' ? v : JSON.stringify(v)]))
  const res = await fetcher(`${API}/${method}`, { method: 'POST', body: form, headers: { Authorization: `Bearer ${token}` } })
  const j = await res.json().catch(() => null) as { ok?: boolean; error?: string } | null
  if (!j?.ok) throw new SlackError(j?.error ?? `HTTP ${res.status}`, method)
  return j as T
}

// A markdown block takes at most 12,000 characters; a longer reply is posted in parts, split at a line where it can be.
const PART_CHARS = 11_000
export function parts(text: string, max = PART_CHARS): string[] {
  const out: string[] = []
  let rest = text
  while (rest.length > max) {
    const cut = rest.lastIndexOf('\n', max)
    const at = cut > max / 2 ? cut : max
    out.push(rest.slice(0, at))
    rest = rest.slice(at).replace(/^\n/, '')
  }
  return [...out, rest]
}

// A thread the bot writes in. say posts what stays, in parts when it is long. show keeps one working message: posted
// the first time, edited when what it shows changes, and taken away by clear, which logs it when Slack will not.
type Thread = { say: (text: string) => Promise<void>; show: (text: string) => Promise<void>; clear: () => Promise<void> }
export type Threads = (channel: string, thread: string) => Thread

export const threads = (fetcher: typeof fetch, botToken: string, log: (line: string) => void): Threads => (channel, thread) => {
  const message = (text: string) => ({ channel, text: text.slice(0, 3000), blocks: [{ type: 'markdown', text }] })
  const post = (text: string) => call<{ ts: string }>(fetcher, botToken, 'chat.postMessage', { ...message(text), thread_ts: thread, unfurl_links: false })
  let ts: string | undefined, shown: string | undefined
  return {
    async say(text) { for (const part of parts(text)) await post(part) },
    async show(text) {
      if (text === shown) return
      if (ts) await call(fetcher, botToken, 'chat.update', { ...message(text), ts })
      else ({ ts } = await post(text))
      shown = text
    },
    async clear() {
      if (ts) await call(fetcher, botToken, 'chat.delete', { channel, ts }).catch((err: unknown) => log(`A working message was not removed: ${(err as Error).message}`))
    },
  }
}
