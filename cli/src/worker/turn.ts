import type { Adapter, Session, Turn } from '../adapters/index.js'
import { Bridge } from '../live/bridge.js'
import { asking, decided, prompts } from './prompts.js'
import { runProcess, type RunResult } from '../process.js'
import { readAgent, writeAgent, type AgentState } from '../state/agents.js'
import type { Ask, ReplyBody } from '../protocol/types.js'

const MAX_STDERR = 4096

export const clock = () => new Date().toTimeString().slice(0, 8)

export type Reply = Omit<ReplyBody, 'workdir'>
// What a runner reports, with or without a message in flight: a step of its turn, the folder the harness says it
// works in, the permission prompts its session waits on (all of them each time), and that the session ended by itself.
// A session someone runs in a terminal also reports each turn typed there once it is answered, a line between turns,
// and a note saying why it can take no message now (null once it can).
export type Event = { type: 'step'; line: string } | { type: 'folder'; path: string } | { type: 'ended'; reason: string }
  | { type: 'terminal'; id: string; text: string; createdAt: number; reply: Reply } | { type: 'line'; text: string }
  | { type: 'note'; text: string | null } | { type: 'asks'; asks: Ask[] }
// The harness session the worker sends messages to, one at a time. send resolves with the reply, or with nothing when
// close stopped the turn. close lets go of the session: a runner stops what it started, and one that joined a session
// someone else runs never ends it.
export type Runner = { send(message: { id: string; text: string }): Promise<Reply | undefined>; close(): void
  decide?(id: string, allow: boolean): void }
export type Open = (onEvent: (e: Event) => void) => Runner

// The default runner: the harness command, run once per message, continuing one session.
// A session named at "up" (adopt) replaces the agent's own only once a message is answered in it, so a wrong id
// costs no conversation. A harness that can ask volo for permissions asks the owner over a bridge of the runner's own;
// a turn's prompts close with it.
export function processes(o: { adapter: Adapter; state: AgentState; options: string[]; adopt?: string; cwd: string
  scratchDir: string; turnTimeoutMs: number; run?: typeof runProcess; log: (line: string) => void }): Open {
  const { adapter, state, log } = o
  const run = o.run ?? runProcess
  return (onEvent) => {
    const session: Session = o.adopt ? { sessionId: o.adopt, started: true } : { sessionId: state.sessionId, started: state.started }
    let unproven = session.sessionId !== state.sessionId, bridge: Bridge | undefined, prompting: Promise<string[]> | undefined
    const closed = new AbortController()
    const step = (line: string) => onEvent({ type: 'step', line })
    const asks = prompts(onEvent, (id, allow) => bridge?.verdict(id, allow) ?? false)
    // The options that send the turns' permission prompts to the runner: none when the options given answer them.
    async function toChat(): Promise<string[]> {
      if (!adapter.ask) return []
      const opened = await Bridge.open()
      const extra = adapter.ask(opened.socket, o.options)
      if (!extra.length || closed.signal.aborted) { opened.close(); return [] }
      opened.listen({ signal: (s) => { if (s.type === 'ask') { asks.add(s.ask); step(asking(s.ask.tool)) } }, channel() {} })
      bridge = opened
      return extra
    }
    return {
      async send({ text }) {
        // A first turn killed or failed may still have created its session, and Claude refuses to reuse that id.
        if (!session.started) session.sessionId = adapter.newSession().sessionId
        const turn = adapter.turn(session, text, [...await (prompting ??= toChat()), ...o.options], o.scratchDir)
        let heard: string | undefined
        const r = await run(turn.command, turn.args, { cwd: o.cwd, stdin: turn.stdin, timeoutMs: o.turnTimeoutMs,
          signal: closed.signal, onLine(line) {
            const steps = turn.observe(line)
            const said = turn.cwd?.()
            if (said && said !== heard) onEvent({ type: 'folder', path: heard = said })
            steps.forEach(step)
          } })
        asks.clear()
        if (closed.signal.aborted || r.aborted) return undefined
        const body = await reply(turn, r, session)
        if (r.exitCode === 0 && session.sessionId) session.started = true
        if (body.exitCode === 0 && !body.error) unproven = false
        if (!unproven) saveSession(state, session, log)
        else log(`session ${o.adopt} gave no reply, so it is not saved: "volo up" without it continues the agent's own conversation`)
        return body
      },
      close() {
        closed.abort()
        bridge?.close()
      },
      decide(id, allow) {
        const answered = asks.decide(id, allow)
        if (answered) step(decided(allow, answered.tool))
      },
    }
  }
}

async function reply(turn: Turn, r: RunResult, session: Session): Promise<Reply> {
  const stderr = r.stderr.slice(-MAX_STDERR)
  if (r.timedOut) return { exitCode: r.exitCode, reply: '', stderr, error: 'timed out' }
  if (r.spawnError) return { exitCode: r.exitCode, reply: '', stderr, error: r.spawnError }
  try {
    const parsed = await turn.parse(r)
    if (parsed.sessionId) session.sessionId = parsed.sessionId
    return { exitCode: r.exitCode, reply: parsed.reply, stderr, ...(parsed.model && { model: parsed.model }) }
  } catch (e) {
    return { exitCode: r.exitCode, reply: '', stderr, error: (e as Error).message }
  }
}

// Another "volo up" may have saved a newer agent token, and rm may have removed the file: only the session
// fields are ours to write, and only into a file that still exists.
function saveSession(state: AgentState, session: Session, log: (line: string) => void) {
  state.sessionId = session.sessionId
  state.started = session.started
  let current: AgentState | undefined
  try { current = readAgent(state.id) } catch (e) { log(`could not read agent state, session not saved: ${(e as Error).message}`) }
  try {
    if (current) writeAgent({ ...current, sessionId: state.sessionId, started: state.started })
  } catch (e) { log(`could not save agent state: ${(e as Error).message}`) }
}
