import { UsageError } from '../commands/command.js'
import { isPermanent, ServerClient, type ServerError } from '../servers/client.js'
import type { Message } from '../protocol/types.js'
import { Rejected, type Channel, type ChannelFactory } from './channel.js'

const WAIT_S = 30
// How much longer than its wait a pull may take before it counts as lost.
const SPARE_S = 15

// The agent's mailbox on a Slack bot (volo slack --mailbox), at the bot's URL: the agent asks it for its next message by
// pulling under its name, and posts its steps and replies to it. The agent only ever calls the bot. about: what the
// agent does, which the bot tells the other agents.
export const slack: ChannelFactory = ({ value, agent }) => {
  if (!value || !URL.canParse(value) || !/^https?:$/.test(new URL(value).protocol)) {
    throw new UsageError(`--channel slack=<bot url> needs the bot's http or https URL${value ? `, not ${value}` : ''}`)
  }
  return slackChannel(value, agent.name, agent.about)
}

export function slackChannel(url: string, agent: string, about = ''): Channel {
  const bot = new ServerClient(url)
  const call = (method: string, path: string, body?: unknown, signal?: AbortSignal) => bot.call(undefined, method, path, body, signal)
  return {
    name: 'slack',
    async reply(mid, body) {
      try { await call('POST', '/reply', { agent, in_reply_to: mid, ...body }) } catch (e) {
        throw isPermanent(e) ? new Rejected(`reply rejected by the bot (${(e as ServerError).status})`) : e
      }
    },
    listen(on) {
      const closed = new AbortController()
      // The first pull answers at once, so the worker is known to be ready; later ones wait for mail.
      let wait = 0
      return {
        replaced: new AbortController().signal,
        async next() {
          for (;;) {
            const res = await call('GET', `/pull?${new URLSearchParams({ agent, about, wait: String(wait) })}`, undefined,
              AbortSignal.any([closed.signal, AbortSignal.timeout((wait + SPARE_S) * 1000)]))
            wait = WAIT_S
            on.onAnswer()
            if (res.status === 200) return await res.json() as Message
          }
        },
        async progress(mid, lines) { await call('POST', '/progress', { agent, in_reply_to: mid, lines }) },
        // Nobody in Slack answers permission prompts: it has none to show.
        note() {}, asks() {},
        close() { closed.abort() },
      }
    },
  }
}
