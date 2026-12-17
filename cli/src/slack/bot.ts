import type { Desk } from '../dispatch.js'
import type { Post } from './api.js'

export type SlackEvent = { type: string; subtype?: string; bot_id?: string; user?: string; text?: string
  channel: string; channel_type?: string; ts: string; thread_ts?: string }

// A message a person wrote has no subtype, or one of these; the rest are edits, joins and the like.
const WRITTEN = [undefined, 'file_share', 'thread_broadcast']

// Slack's way in to the desk: a mention of the bot in a channel, or a direct message to it, is a request, and its
// thread is the conversation, where everything said about it is posted.
export const requests = (desk: Desk, botUser: string, post: Post) => async (e: SlackEvent): Promise<void> => {
  if (!WRITTEN.includes(e.subtype) || e.bot_id || !e.user || e.user === botUser) return
  if (e.type !== 'app_mention' && !(e.type === 'message' && e.channel_type === 'im')) return
  const thread = e.thread_ts ?? e.ts
  await desk.take(`${e.channel}:${thread}`, plain(e.text ?? '', botUser), (markdown) => post(e.channel, thread, markdown))
}

// Slack writes a mention as <@U…>, a link as <url|label> and escapes &, < and >.
export function plain(text: string, botUser: string): string {
  return text.replaceAll(`<@${botUser}>`, '')
    .replace(/<((?:https?|mailto):[^|>]+)(?:\|[^>]*)?>/g, '$1')
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
    .trim()
}
