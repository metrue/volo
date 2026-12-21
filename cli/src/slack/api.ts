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

// A thread the bot writes in. say posts what stays, in parts when it is long. show sets the bot's status there, the
// line Slack keeps under a thread as the bot's name and then the status. Slack drops a status when the bot posts, and
// after two minutes, so one that stays is set again. clear takes it away at once, and logs it when Slack will not.
// A Slack thread: its channel, and the ts of the message that starts it.
export type Where = { channel: string; thread: string }
type Thread = { say: (text: string) => Promise<void>; show: (status: string) => Promise<void>; clear: () => Promise<void> }
export type Threads = (channel: string, thread: string) => Thread

export const threads = (fetcher: typeof fetch, botToken: string, log: (line: string) => void): Threads => (channel, thread) => {
  const post = (text: string) => call(fetcher, botToken, 'chat.postMessage',
    { channel, text: text.slice(0, 3000), blocks: [{ type: 'markdown', text }], thread_ts: thread, unfurl_links: false })
  const set = (status: string) => call(fetcher, botToken, 'assistant.threads.setStatus', { channel_id: channel, thread_ts: thread, status })
  let shown = false
  return {
    async say(text) { for (const part of parts(text)) await post(part) },
    async show(status) { await set(status); shown = true },
    async clear() {
      if (shown) await set('').catch((err: unknown) => log(`A status was not cleared: ${(err as Error).message}`))
    },
  }
}
