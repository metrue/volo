const API = 'https://slack.com/api'

export class SlackError extends Error {
  constructor(readonly code: string, method: string) { super(`Slack ${method}: ${code}`) }
}

// Slack's Web API: a POST of JSON with a token, answered { ok, error? }.
export async function call<T>(fetcher: typeof fetch, token: string, method: string, body: Record<string, unknown> = {}): Promise<T> {
  const res = await fetcher(`${API}/${method}`, { method: 'POST', body: JSON.stringify(body),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8' } })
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

export type Post = (channel: string, thread: string, text: string) => Promise<void>

export const poster = (fetcher: typeof fetch, botToken: string): Post => async (channel, thread, text) => {
  for (const part of parts(text)) {
    await call(fetcher, botToken, 'chat.postMessage', { channel, thread_ts: thread, text: part.slice(0, 3000),
      blocks: [{ type: 'markdown', text: part }], unfurl_links: false })
  }
}
