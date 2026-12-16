import type { Ask } from '../protocol/types.js'
import { asking, decided, prompts } from '../worker/prompts.js'
import type { Open, Reply } from '../worker/turn.js'
import type { Edges } from './bridge.js'

// What a harness tells of its session; cwd is the folder the session is in. A turn is done with its reply or an error.
// A permission prompt for a call (its tool and input) shows as waiting, then as an ask once volo's channel can answer it;
// ran says a call ran or failed.
export type Signal = { cwd?: string } & (
  | { type: 'start'; model?: string; fresh: boolean }
  | { type: 'prompt'; turn: string; text: string; message?: string }
  | { type: 'tool'; turn: string; line: string }
  | { type: 'waiting'; turn: string; tool: string; call: string }
  | { type: 'ask'; ask: Ask }
  | { type: 'ran'; call: string }
  | { type: 'done'; turn: string; reply: string }
  | { type: 'done'; turn: string; error: string }
  | { type: 'idle' }
  | { type: 'end' }
  | { type: 'folder' })
// What the chat says of a harness: its name; why its session takes no message: before it starts, before volo's
// channel connects, and once the channel stopped; and why a message it was given has not started.
export type Texts = { name: string; starting: string; noChannel: string; channelStopped: string; waiting: string }

export const BUSY = 'a turn typed in the terminal took this message; it goes in again once that turn ends'
export const HELD = 'held: a turn typed in the terminal is running'
export const STOPPED = 'stopped in the terminal'
const ENDED = 'the session ended', NO_ANSWER = 'the session stopped without an answer'

const WAITING_MS = 10_000
const KNOWN = 100

type Pending = { id: string; text: string; answer: (r: Reply | undefined) => void; tries: number; delivered: boolean
  timer?: NodeJS.Timeout }
// A turn of the session: the message that started it, or the prompt typed in the terminal. part counts the times
// it went on after it was done, as your own Stop hook can make one of Claude's do.
type Turn = { promptId: string; message?: Pending; typed?: string; at: number; part: number }

const failed = (error: string): Reply => ({ exitCode: null, reply: '', stderr: '', error })

// A session someone runs in a terminal, joined through what its harness signals and volo's channel. It takes messages
// only once it started and the channel is connected. A message goes in only while the session is idle; it counts as
// running once a turn starts from it, and its turn ends at the first of its being done, the session going idle, a new
// prompt or the session's end. A message attached to a turn already under way lost the race: it goes
// in once more at the next idle moment, marked as a repeat. One that no turn takes up within 10 s waits on, and the chat
// says why: Claude Code holds a message while a menu or dialog is open in its terminal. The permission prompts of a turn
// go to the chat, to be answered there or in the terminal: each is open until it is answered, its call runs or its turn
// ends. With messagesOnly, a typed turn's stay in the terminal.
export function live(bridge: Edges, o: { texts: Texts; messagesOnly: boolean; exited: Promise<string>; waitingMs?: number }): Open {
  return (onEvent) => {
    // ending: the session said it ends, and the harness exits or starts another next, so its channel stopping is no news.
    let started = false, channel: 'never' | 'on' | 'off' = 'never', closed = false, ending = false
    let note: string | null | undefined, model: string | undefined, cwd: string | undefined, given: string | undefined
    let turn: Turn | undefined, last: Turn | undefined, pending: Pending | undefined
    // The open prompts, each with its call: Claude Code names the call it asks for in the hook just before the channel.
    let call: string | undefined
    const known: string[] = [], calls = new Map<string, string>()
    const step = (line: string) => onEvent({ type: 'step', line })
    const asks = prompts(onEvent, (id, allow) => bridge.verdict(id, allow))
    const forget = () => { calls.clear(); asks.clear() }

    // A message's files stay where its turn found them, even when a cd in Bash moves the session: the folder it moved to
    // is given once no message's turn runs, by the next message at the latest.
    const folder = () => {
      if (cwd !== given && !turn?.message) onEvent({ type: 'folder', path: given = cwd! })
    }

    const say = () => {
      const { starting, noChannel, channelStopped } = o.texts
      const now = !started ? starting : channel === 'never' ? noChannel : channel === 'off' ? channelStopped : null
      if (now !== note) onEvent({ type: 'note', text: note = now })
    }

    const answer = (r: Reply | undefined) => {
      const p = pending
      clearTimeout(p?.timer)
      pending = undefined
      p?.answer(r)
    }

    // A delivery no turn takes up is not made again: the harness holds it, and a second would run as well.
    const watch = (p: Pending) => {
      clearTimeout(p.timer)
      p.timer = setTimeout(() => step(o.texts.waiting), o.waitingMs ?? WAITING_MS)
    }

    function deliver() {
      const p = pending
      if (!p || p.delivered || turn || note !== null || closed) return
      if (!bridge.deliver({ id: p.id, text: p.text, ...(p.tries > 0 && { repeat: true as const }) })) return
      p.delivered = true
      watch(p)
    }

    // Ends the turn; once the session is idle, a message waiting goes in.
    function end(reply: Reply, idle = true) {
      const t = turn!, said = t.typed ?? t.message?.text
      turn = undefined
      forget()
      last = t
      if (t.message && t.part === 0) { if (pending === t.message) answer(reply) }
      else if (!o.messagesOnly && said) {
        onEvent({ type: 'terminal', id: t.part ? `${t.promptId}-${t.part}` : t.promptId, text: said, createdAt: t.at, reply })
      }
      if (!idle) return
      if (pending?.delivered) watch(pending)
      deliver()
    }

    function prompt({ turn: promptId, text, message: from }: Extract<Signal, { type: 'prompt' }>) {
      const mine = pending !== undefined && from === pending.id ? pending : undefined
      clearTimeout(pending?.timer)
      if (known.includes(promptId)) {
        // Attached to a turn already under way: it did not start one.
        if (mine && turn?.message !== mine) {
          mine.delivered = false
          if (++mine.tries >= 2) answer(failed('the session was busy; send it again'))
          else step(BUSY)
        }
        return
      }
      known.push(promptId)
      if (known.length > KNOWN) known.shift()
      if (turn) end(failed(NO_ANSWER), false)
      turn = { promptId, at: Date.now(), part: 0, ...(mine ? { message: mine } : from ? {} : { typed: text }) }
      if (turn.typed && pending && !pending.delivered) step(HELD)
    }

    const connected = (on: boolean) => {
      channel = on ? 'on' : 'off'
      if (!on) {
        forget()
        if (ending) return
      }
      say()
      deliver()
    }
    const signal = (s: Signal) => {
      if (closed) return
      if (s.cwd !== undefined) cwd = s.cwd
      folder()
      const promptId = 'turn' in s ? s.turn : undefined
      // A turn that goes on after it was done is running again.
      if (!turn && s.type !== 'prompt' && promptId !== undefined && last?.promptId === promptId) turn = { ...last, part: last.part + 1 }
      const ours = turn?.promptId === promptId ? turn : undefined
      switch (s.type) {
        case 'start':
          started = true
          ending = false
          model = s.model ?? model
          if (s.fresh) {
            const line = `new ${o.texts.name} session`
            onEvent({ type: 'line', text: o.messagesOnly ? `${line}; turns typed in its terminal stay there` : line })
          }
          say()
          deliver()
          return
        case 'prompt': return prompt(s)
        case 'tool':
          if (ours?.message && ours.part === 0) step(s.line)
          return
        case 'waiting':
          call = s.call
          if (ours && (ours.message || (pending && !o.messagesOnly))) step(asking(s.tool))
          return
        case 'ask':
          if (!turn || (o.messagesOnly && !turn.message)) return
          if (call) calls.set(s.ask.id, call)
          call = undefined
          asks.add(s.ask)
          return
        case 'ran': {
          const id = [...calls].find(([, c]) => c === s.call)?.[0]
          if (id) { calls.delete(id); asks.shut(id) }
          return
        }
        case 'done':
          if (ours) end('error' in s ? failed(s.error) : { exitCode: 0, reply: s.reply, stderr: '', ...(model && { model }) })
          return
        case 'idle':
          if (turn) end(failed(NO_ANSWER))
          return
        case 'end':
          ending = true
          if (turn) end(failed(ENDED))
      }
    }
    bridge.listen({ signal, channel: connected })

    void o.exited.then((reason) => {
      if (closed) return
      closed = true
      if (turn) end(failed(ENDED), false)
      answer(failed(ENDED))
      onEvent({ type: 'ended', reason })
    })
    say()

    return {
      send(m) {
        return new Promise<Reply | undefined>((resolve) => {
          folder()
          pending = { id: m.id, text: m.text, answer: resolve, tries: 0, delivered: false }
          if (turn?.typed) step(HELD)
          deliver()
        })
      },
      close() {
        closed = true
        answer(undefined)
      },
      decide(id, allow) {
        const answered = asks.decide(id, allow)
        if (!answered) return
        calls.delete(id)
        if (turn?.message && turn.part === 0) step(decided(allow, answered.tool))
      },
    }
  }
}
