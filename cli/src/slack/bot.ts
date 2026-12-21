import type { Request, Said } from '../dispatch.js'
import { call, type Threads, type Where } from './api.js'

export type SlackEvent = { type: string; subtype?: string; bot_id?: string; user?: string; text?: string
  channel: string; channel_type?: string; ts: string; thread_ts?: string }
type Posted = { ts: string; user?: string; bot_id?: string; username?: string; subtype?: string; text?: string }
// Where a request is taken: the desk of a server's agents, or the mailboxes the bot keeps itself.
export type Taker = { take(r: Request, at: Where): Promise<void> }

// A message someone wrote, a person or a bot, has no subtype or one of these; the rest are edits, joins and the like.
const WRITTEN = [undefined, 'file_share', 'thread_broadcast', 'bot_message']
// Outside a thread, what was said before a request is the channel's latest messages, no older than this.
const RECENT = 50, RECENT_S = 86400
const THREAD = 999

// Slack's way in to the desk: a mention of the bot in a channel, or a direct message to it, is a request. A message
// without a mention, in a thread the bot has posted in, is overheard: the desk finds out whether it is one. What the
// desk says about it is posted in its thread, and what the desk shows meanwhile is the bot's status there, cleared
// once the desk is done with the request.
export const requests = (desk: Taker, slack: Slack, threads: Threads) => async (e: SlackEvent): Promise<void> => {
  if (!WRITTEN.includes(e.subtype) || e.bot_id || !e.user || e.user === slack.botUser) return
  const asked = e.type === 'app_mention' || (e.type === 'message' && e.channel_type === 'im')
  const joined = asked ? undefined : await slack.joined(e)
  if (!asked && !joined) return
  const at = { channel: e.channel, thread: e.thread_ts ?? e.ts }
  const { say, show, clear } = threads(at.channel, at.thread)
  try {
    await desk.take({ text: await slack.plain(e.text ?? ''), from: await slack.name(e.user), say, show,
      before: () => slack.before(e, joined), overheard: !asked }, at)
  } finally {
    await clear()
  }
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

  // The thread up to e, when e is a message in one the bot has posted in. A message that mentions the bot is left to
  // its app_mention, which Slack sends beside it.
  async joined(e: SlackEvent): Promise<Posted[] | undefined> {
    if (e.type !== 'message' || !e.thread_ts || e.text?.includes(`<@${this.botUser}>`)) return undefined
    const thread = await this.thread(e)
    return thread.some((m) => m.user === this.botUser) ? thread : undefined
  }

  // What was said before the request e, oldest first: its thread up to it, read already or not, or the channel's
  // latest messages when it starts one. The bot's own posts are there too: they say who took what.
  async before(e: SlackEvent, thread?: Posted[]): Promise<Said[]> {
    const said = thread ?? (e.thread_ts ? await this.thread(e)
      : (await this.read(e, 'conversations.history', { oldest: String(Number(e.ts) - RECENT_S), limit: RECENT })).reverse())
    const written = said.filter((m) => m.text && Number(m.ts) < Number(e.ts) && WRITTEN.includes(m.subtype))
    return Promise.all(written.map(async (m) => ({ from: m.user ? await this.name(m.user) : m.username ?? 'a bot', text: await this.plain(m.text!) })))
  }

  said(at: Where, before: number): Promise<Said[]> {
    return this.before({ type: 'message', channel: at.channel, thread_ts: at.thread, ts: String(before / 1000) })
  }

  private thread(e: SlackEvent): Promise<Posted[]> {
    return this.read(e, 'conversations.replies', { ts: e.thread_ts, limit: THREAD })
  }

  private read(e: SlackEvent, method: string, args: Record<string, unknown>): Promise<Posted[]> {
    return call<{ messages: Posted[] }>(this.fetcher, this.botToken, method, { channel: e.channel, latest: e.ts, ...args }).then((r) => r.messages)
  }
}
