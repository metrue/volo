import type { Connection, Hears } from '../servers/connection.js'
import type { CopyBody, Message, ReplyBody } from '../protocol/types.js'

// A way messages reach an agent and its answers go back: a server, a Slack bot, a folder. The worker takes the next
// message from whichever channel has one, runs the turn, and gives the channel its steps and its reply; what the
// channel does with them, an ack, the steps, the whole reply, is its own business.
export type Channel = {
  name: string
  listen(on: Required<Hears>): Pick<Connection, 'next' | 'progress' | 'note' | 'asks' | 'replaced' | 'close'>
  reply(mid: string, body: ReplyBody): Promise<void>
  // The files a message came with, by their place in it.
  file?(mid: string, n: number): Promise<Uint8Array>
  // A channel that keeps the agent's turns is sent a copy of each turn that came from elsewhere.
  copy?(body: CopyBody): Promise<Pick<Message, 'id'>>
  // Brings the channel's far end back when it stops answering.
  revive?(): Promise<void>
  // It shows the harness's permission prompts and takes their answers; without one that does, the harness refuses by
  // itself what its settings do not allow.
  prompts?: true
}

export type Copying = Channel & Required<Pick<Channel, 'copy'>>
export const keepsCopies = (c: Channel): c is Copying => Boolean(c.copy)

// What a channel module's default export makes, for one agent; value is what follows its name in --channel name=value.
export type ChannelFactory = (o: { value?: string; agent: ChannelAgent }) => Channel | Promise<Channel>
export type ChannelAgent = { id: string; name: string; address: string; cwd: string; about?: string }

// A reply the channel will never take: the worker sends it a short one saying so, once.
export class Rejected extends Error {}
// Another worker holds the agent on this channel.
export class Replaced extends Error {}
