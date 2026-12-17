import type { OwnedServer } from '../src/commands/command.js'
import type { AgentStatus, Message } from '../src/protocol/types.js'

// A server's owner API, with agents listed as given and each turn answered by its agent's function, at once.
export const agent = (id: string, online: boolean, extra: Partial<AgentStatus> = {}): AgentStatus =>
  ({ id, address: id.replace(/-(?=[^-]*$)/, '@'), harness: 'claude', online, lastSeen: null, queued: 0, ...extra })

export function fakeServer(agents: AgentStatus[], replies: Record<string, (text: string) => Partial<Message>>) {
  const sent: Array<{ id: string; text: string; waitS: number }> = []
  let n = 0
  const server = { name: 'team.test', url: 'https://team.test', owner: 'OWNER', client: {
    list: async () => agents,
    send: async (_o: string, id: string, text: string, waitS: number) => {
      sent.push({ id, text, waitS })
      return { id: `m${++n}`, text, status: 'queued', createdAt: 0 } as Message
    },
    getMessage: async (_o: string, id: string, mid: string) => {
      const asked = sent.find((_, i) => `m${i + 1}` === mid)!
      return { id: mid, text: asked.text, createdAt: 0, status: 'done', reply: '', ...replies[id]?.(asked.text) } as Message
    },
  } } as unknown as OwnedServer
  return { server, sent }
}
