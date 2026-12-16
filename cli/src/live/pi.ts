// volo's extension for Pi, which volo pi loads with pi -e and --volo-socket <path>: it tells the volo pi that started the
// session what the session does, over that socket, and hands Pi the messages volo delivers. It ends Pi when volo pi is
// gone. Only the socket's path is passed, as an argument, so the tools Pi runs see nothing of volo.
import { randomUUID } from 'node:crypto'
import { connect, type Socket } from 'node:net'
import { createInterface } from 'node:readline'
import { parseEvent, textOf, toolLine } from '../adapters/progress.js'
import type { Delivery } from './bridge.js'
import { STOPPED, type Signal } from './session.js'

type Said = { role: string; content: unknown; stopReason?: string; errorMessage?: string }
type Context = { mode: string; cwd: string; model?: { id: string }; isIdle(): boolean; shutdown(): void }
type Handler = (e: { reason?: string; message?: Said; toolName?: string; input?: unknown }, ctx: Context) => void
type Pi = {
  on(event: string, handler: Handler): void
  registerFlag(name: string, o: { description: string; type: 'string' }): void
  getFlag(name: string): unknown
  sendUserMessage(text: string): void
}

export default function volo(pi: Pi) {
  pi.registerFlag('volo-socket', { description: 'the socket of the volo pi that started this session', type: 'string' })
  let link: Socket | undefined, turn: string | undefined, said: Said | undefined
  // A run is open from its agent_start to the agent_settled after its agent_end: Pi also settles a run that never
  // started, when a prompt typed and one sent meet.
  let run: 'open' | 'ended' | undefined
  let sent: Delivery | undefined, held: Delivery | undefined
  const tell = (s: Signal) => link?.write(`${JSON.stringify({ signal: s })}\n`)

  // Pi drops a message sent while a run is open, and isIdle() lags one just sent, so a message waits for the run to
  // settle.
  const deliver = (d: Delivery, c: Context) => {
    held = run || !c.isIdle() ? d : undefined
    if (held) return
    sent = d
    pi.sendUserMessage(d.text)
  }
  const finish = () => {
    if (turn === undefined) return
    tell(said?.stopReason === 'aborted' ? { type: 'done', turn, error: STOPPED }
      : said?.stopReason === 'error' ? { type: 'done', turn, error: said.errorMessage || 'the turn failed' }
      : { type: 'done', turn, reply: textOf(said?.content) })
    turn = said = undefined
  }

  pi.on('session_start', (e, c) => {
    const socket = pi.getFlag('volo-socket')
    if (c.mode !== 'tui' || typeof socket !== 'string') return
    const l = link = connect(socket)
    l.on('error', () => {})
    l.on('close', () => { if (link === l) c.shutdown() })
    const start: Signal = { type: 'start', cwd: c.cwd, fresh: e.reason !== 'reload', ...c.model && { model: c.model.id } }
    l.write(`${JSON.stringify({ channel: true })}\n${JSON.stringify({ signal: start })}\n`)
    createInterface({ input: l }).on('line', (line) => {
      const d = parseEvent(line)
      if (d) deliver(d as Delivery, c)
    })
  })
  pi.on('session_shutdown', () => {
    tell({ type: 'end' })
    link?.end()
    link = undefined
  })
  pi.on('agent_start', () => { run = 'open' })
  pi.on('message_start', (e) => {
    if (e.message?.role !== 'user') return
    finish()
    const text = textOf(e.message.content), message = sent?.text.trim() === text ? sent.id : undefined
    if (message) sent = undefined
    tell({ type: 'prompt', turn: turn = randomUUID(), text, ...message && { message } })
  })
  pi.on('message_end', (e) => { if (e.message?.role === 'assistant') said = e.message })
  pi.on('tool_call', (e) => { if (turn !== undefined) tell({ type: 'tool', turn, line: toolLine(e.toolName, e.input) }) })
  pi.on('agent_end', () => { if (run) run = 'ended' })
  pi.on('agent_settled', (_, c) => {
    if (run !== 'ended') return
    run = undefined
    finish()
    if (held) deliver(held, c)
  })
}
