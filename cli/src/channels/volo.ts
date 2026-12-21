import { isPermanent, ServerError, type ServerClient } from '../servers/client.js'
import { Rejected, Replaced, type Channel } from './channel.js'

// A server as a channel: the agent's own page and chat, rooms, and the copies of its turns from elsewhere.
export function voloChannel(name: string, client: ServerClient, agentToken: string, id: string, revive?: () => Promise<void>): Channel {
  return {
    name, prompts: true,
    listen: (on) => client.connect(agentToken, id, on),
    async reply(mid, body) {
      try { await client.reply(agentToken, id, mid, body) } catch (e) {
        if (e instanceof ServerError && e.status === 401) throw new Replaced(e.message)
        throw isPermanent(e) ? new Rejected(`reply rejected by server (${(e as ServerError).status})`) : e
      }
    },
    file: (mid, n) => client.file(agentToken, id, mid, n),
    copy: (body) => client.copy(agentToken, id, body),
    revive,
  }
}
