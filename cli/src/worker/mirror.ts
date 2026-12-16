import { randomUUID } from 'node:crypto'
import { isPermanent, type ServerClient, type ServerError } from '../servers/client.js'
import { readOutbox, writeOutbox, type OutboxEntry } from '../state/agents.js'
import type { CopyBody, LinkName } from '../protocol/types.js'

type Link = { name: LinkName; agentToken: string; client: Pick<ServerClient, 'copy'> }

// Copies turns to a server that did not run them: a finished turn to the worker's other server, and a turn typed in the
// terminal or a line between turns to every server. A copy waits in the outbox while its server is unreachable, until
// it answers again.
export class Mirror {
  // Outbox changes are serialised: a flush and a finished turn may both update it.
  private saved = Promise.resolve()
  private flushing = new Set<Link>()
  private sending = new Set<Promise<void>>()
  // Until when each server refuses turns typed in the terminal: the account copied all its plan allows today.
  private full = new Map<LinkName, number>()

  constructor(private id: string, private log: (line: string) => void,
    private unlessAborted: <T>(p: Promise<T>) => Promise<T | 'abort'>) {}

  copy(link: Link, body: CopyBody): Promise<void> {
    const sent = this.send(link, body)
    this.sending.add(sent)
    void sent.finally(() => this.sending.delete(sent))
    return sent
  }

  // Resolves once every copy under way, and any it led to, is over.
  async idle(): Promise<void> {
    while (this.sending.size) await Promise.all(this.sending)
  }

  async flush(link: Link): Promise<void> {
    if (this.flushing.has(link)) return
    this.flushing.add(link)
    try {
      for (const { body } of readOutbox(this.id).filter((e) => e.link === link.name)) {
        if (!this.refuses(link, body)) {
          try { await link.client.copy(link.agentToken, this.id, body) } catch (e) {
            if (!isPermanent(e)) return
            this.rejected(link, body, e as ServerError)
          }
        }
        await this.update((entries) => entries.filter((e) => e.link !== link.name || e.body.sourceId !== body.sourceId))
      }
    } finally { this.flushing.delete(link) }
  }

  private async send(link: Link, body: CopyBody): Promise<void> {
    if (this.refuses(link, body)) return
    try { await this.unlessAborted(link.client.copy(link.agentToken, this.id, body)) } catch (e) {
      if (isPermanent(e)) return this.rejected(link, body, e as ServerError)
      this.log(`${link.name}: turn ${body.sourceId.slice(0, 8)} not copied yet (${(e as Error).message})`)
      await this.update((entries) => [...entries, { link: link.name, body }])
    }
  }

  private refuses(link: Link, body: CopyBody) {
    return body.origin === 'terminal' && Date.now() < (this.full.get(link.name) ?? 0)
  }

  private update(change: (entries: OutboxEntry[]) => OutboxEntry[]) {
    return (this.saved = this.saved.then(() => writeOutbox(this.id, change(readOutbox(this.id))))
      .catch((e) => this.log(`outbox not saved: ${(e as Error).message}`)))
  }

  // A server that copied all the turns typed in the terminal its plan allows today is sent none until it resets, and
  // a line saying so.
  private rejected(link: Link, body: CopyBody, e: ServerError) {
    this.log(`${link.name}: copy rejected (${e.message}); turn ${body.sourceId.slice(0, 8)} is not copied there`)
    if (e.over?.limit !== 'terminalTurnsPerDay' || this.refuses(link, body)) return
    this.full.set(link.name, e.over.resetsAt)
    void this.copy(link, { sourceId: randomUUID(), text: e.detail ?? 'Turns typed in the terminal stay there today.',
      createdAt: Date.now(), origin: 'line' })
  }
}
