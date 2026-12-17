import type { Desk } from '../dispatch.js'
import { call, type Post } from './api.js'

export type SlackEvent = { type: string; subtype?: string; bot_id?: string; user?: string; text?: string
  channel: string; channel_type?: string; ts: string; thread_ts?: string }
type Said = { ts: string; user?: string; bot_id?: string; username?: string; subtype?: string; text?: string }

// A message a person wrote has no subtype, or one of these; the rest are edits, joins and the like.
const WRITTEN = [undefined, 'file_share', 'thread_broadcast']
// Outside a thread, what was said before a request is the channel's latest messages, no older than this.
const RECENT = 50, RECENT_S = 86400
const THREAD = 999

// Slack's way in to the desk: a mention of the bot in a channel, or a direct message to it, is a request, and its
// thread is the conversation, where everything said about it is posted.
export const requests = (desk: Desk, slack: Slack, post: Post) => async (e: SlackEvent): Promise<void> => {
  if (!WRITTEN.includes(e.subtype) || e.bot_id || !e.user || e.user === slack.botUser) return
  if (e.type !== 'app_mention' && !(e.type === 'message' && e.channel_type === 'im')) return
  const thread = e.thread_ts ?? e.ts
  await desk.take({ conversation: `${e.channel}:${thread}`, text: await slack.plain(e.text ?? ''), from: await slack.name(e.user), mark: e.ts,
    say: (markdown) => post(e.channel, thread, markdown), before: (after) => slack.before(e, after) })
}

// What the bot reads from Slack: who people are, and what was said before a request.
export class Slack {
  private names = new Map<string, Promise<string>>()

  constructor(private fetcher: typeof fetch, private botToken: string, readonly botUser: string) {}

  // A person's name as Slack shows it; their id when Slack does not say.
  name(user: string): Promise<string> {
    let name = this.names.get(user)
    if (!name) {
      name = call<{ user: { name: string; real_name?: string; profile?: { display_name?: string } } }>(this.fetcher, this.botToken, 'users.info', { user })
        .then(({ user: u }) => u.profile?.display_name || u.real_name || u.name, () => user)
      this.names.set(user, name)
    }
    return name
  }

  // Slack writes a mention as <@U…>, a link as <url|label> and escapes &, < and >. The bot's own mention is left out.
  async plain(text: string): Promise<string> {
    const mentioned = [...new Set([...text.matchAll(/<@([A-Z0-9]+)>/g)].map((m) => m[1]))].filter((u) => u !== this.botUser)
    const names = new Map(await Promise.all(mentioned.map(async (u) => [u, await this.name(u)] as const)))
    return text.replaceAll(`<@${this.botUser}>`, '')
      .replace(/<@([A-Z0-9]+)>/g, (_, u: string) => `@${names.get(u)}`)
      .replace(/<((?:https?|mailto):[^|>]+)(?:\|[^>]*)?>/g, '$1')
      .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
      .trim()
  }

  // What was said before the request e, oldest first, a line for each message: its thread up to it, or the channel's
  // latest messages when it starts one. With after, only what people said since that message, in its thread.
  async before(e: SlackEvent, after?: string): Promise<string> {
    const read = (method: string, args: Record<string, unknown>) =>
      call<{ messages: Said[] }>(this.fetcher, this.botToken, method, { channel: e.channel, latest: e.ts, ...args }).then((r) => r.messages)
    const said = e.thread_ts ? await read('conversations.replies', { ts: e.thread_ts, limit: THREAD })
      : (await read('conversations.history', { oldest: String(Number(e.ts) - RECENT_S), limit: RECENT })).reverse()
    const lines: string[] = []
    for (const m of said) {
      if (!m.text || Number(m.ts) >= Number(e.ts) || !(WRITTEN.includes(m.subtype) || m.bot_id)) continue
      if (after && (Number(m.ts) <= Number(after) || m.user === this.botUser)) continue
      lines.push(`${m.user ? await this.name(m.user) : m.username ?? 'a bot'}: ${await this.plain(m.text)}`)
    }
    return lines.join('\n')
  }
}
