import type { Message } from '../../../protocol/types'
import type { Store } from './store'

// A waiter with `since` also wakes when the message has more than `since` progress lines.
type MessageWaiter = { since?: number; resolve: (m: Message) => void }

// The senders waiting on this agent until their message settles, or shows more progress, or their wait ends.
export class LongPolls {
  private messages = new Map<string, MessageWaiter[]>()

  constructor(private store: Store) {}

  waitForMessage(mid: string, waitMs: number, since?: number): Promise<Message | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.removeMessageWaiter(mid, waiter); resolve(this.store.find(mid)) }, waitMs)
      const waiter: MessageWaiter = { since, resolve: (found) => { clearTimeout(timer); resolve(found) } }
      this.messages.set(mid, [...(this.messages.get(mid) ?? []), waiter])
    })
  }

  settled(m: Message) {
    for (const w of this.messages.get(m.id) ?? []) w.resolve(m)
    this.messages.delete(m.id)
  }

  progressed(m: Message) {
    for (const w of this.messages.get(m.id) ?? []) {
      if (w.since !== undefined && m.progressCount! > w.since) { this.removeMessageWaiter(m.id, w); w.resolve(m) }
    }
  }

  private removeMessageWaiter(mid: string, waiter: MessageWaiter) {
    const rest = (this.messages.get(mid) ?? []).filter((w) => w !== waiter)
    if (rest.length) this.messages.set(mid, rest)
    else this.messages.delete(mid)
  }

  // The agent is being removed: every message wait ends with the message as it is, before its rows go.
  endMessageWaits() {
    for (const [mid, waiters] of this.messages) {
      const m = this.store.find(mid)
      if (m) waiters.forEach((w) => w.resolve(m))
    }
    this.messages.clear()
  }
}
