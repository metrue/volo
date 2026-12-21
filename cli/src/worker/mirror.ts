import { randomUUID } from 'node:crypto'
import type { Copying } from '../channels/channel.js'
import { isPermanent, type ServerError } from '../servers/client.js'
import { readOutbox, writeOutbox, type OutboxEntry } from '../state/agents.js'
import type { CopyBody } from '../protocol/types.js'

type Kept = Pick<Copying, 'name' | 'copy'>

// Copies turns to a server that did not run them: a finished turn to the worker's other servers, and a turn typed in the
// terminal or a line between turns to every server. A copy waits in the outbox while its server is unreachable, until
// it answers again.
export class Mirror {
  // Outbox changes are serialised: a flush and a finished turn may both update it.
  private saved = Promise.resolve()
  private flushing = new Set<Kept>()
  private sending = new Set<Promise<void>>()
  // Until when each server refuses turns typed in the terminal: the account copied all its plan allows today.
  private full = new Map<string, number>()

  constructor(private id: string, private log: (line: string) => void,
    private unlessAborted: <T>(p: Promise<T>) => Promise<T | 'abort'>) {}

  copy(channel: Kept, body: CopyBody): Promise<void> {
    const sent = this.send(channel, body)
    this.sending.add(sent)
    void sent.finally(() => this.sending.delete(sent))
    return sent
  }

  // Resolves once every copy under way, and any it led to, is over.
  async idle(): Promise<void> {
    while (this.sending.size) await Promise.all(this.sending)
  }

  async flush(channel: Kept): Promise<void> {
    if (this.flushing.has(channel)) return
    this.flushing.add(channel)
    try {
      for (const { body } of readOutbox(this.id).filter((e) => e.link === channel.name)) {
        if (!this.refuses(channel, body)) {
          try { await channel.copy(body) } catch (e) {
            if (!isPermanent(e)) return
            this.rejected(channel, body, e as ServerError)
          }
        }
        await this.update((entries) => entries.filter((e) => e.link !== channel.name || e.body.sourceId !== body.sourceId))
      }
    } finally { this.flushing.delete(channel) }
  }

  private async send(channel: Kept, body: CopyBody): Promise<void> {
    if (this.refuses(channel, body)) return
    try { await this.unlessAborted(channel.copy(body)) } catch (e) {
      if (isPermanent(e)) return this.rejected(channel, body, e as ServerError)
      this.log(`${channel.name}: turn ${body.sourceId.slice(0, 8)} not copied yet (${(e as Error).message})`)
      await this.update((entries) => [...entries, { link: channel.name, body }])
    }
  }

  private refuses(channel: Kept, body: CopyBody) {
    return body.origin === 'terminal' && Date.now() < (this.full.get(channel.name) ?? 0)
  }

  private update(change: (entries: OutboxEntry[]) => OutboxEntry[]) {
    return (this.saved = this.saved.then(() => writeOutbox(this.id, change(readOutbox(this.id))))
      .catch((e) => this.log(`outbox not saved: ${(e as Error).message}`)))
  }

  // A server that copied all the turns typed in the terminal its plan allows today is sent none until it resets, and
  // a line saying so.
  private rejected(channel: Kept, body: CopyBody, e: ServerError) {
    this.log(`${channel.name}: copy rejected (${e.message}); turn ${body.sourceId.slice(0, 8)} is not copied there`)
    if (e.over?.limit !== 'terminalTurnsPerDay' || this.refuses(channel, body)) return
    this.full.set(channel.name, e.over.resetsAt)
    void this.copy(channel, { sourceId: randomUUID(), text: e.detail ?? 'Turns typed in the terminal stay there today.',
      createdAt: Date.now(), origin: 'line' })
  }
}
