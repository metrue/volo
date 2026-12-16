// What volo's MCP servers for Claude Code share: the --mcp-config that starts one, answering Claude Code on stdin, and
// the line to the volo that started it, over its bridge socket.
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import type { ToChannel } from './bridge.js'
import type { Signal } from './session.js'

const NEWEST = '2025-11-25'
export type Request = { id?: unknown; method?: string; params?: Record<string, unknown> }

export const config = (script: string, ...args: string[]) =>
  JSON.stringify({ mcpServers: { volo: { command: process.execPath, args: [script, ...args] } } })

export const send = (m: object) => process.stdout.write(`${JSON.stringify(m)}\n`)

// Joins the bridge as its channel: heard takes each line volo sends, and gone runs once the bridge closes.
export function join(socket: string, heard: (m: ToChannel) => void, gone: () => void) {
  const bridge = connect(socket)
  const tell = (m: { channel: true } | { signal: Signal }) => bridge.write(`${JSON.stringify(m)}\n`)
  tell({ channel: true })
  createInterface({ input: bridge }).on('line', (line) => heard(JSON.parse(line) as ToChannel))
  bridge.on('error', () => {})
  bridge.on('close', gone)
  return tell
}

// Answers initialize with these capabilities, a method in answers with what it gives, and any other request with
// nothing; a notification goes to notified. The server ends with its stdin.
export function serve(capabilities: object, o: { instructions?: string; notified?: (m: Request) => void
  answers?: Record<string, (m: Request) => object | Promise<object>> }) {
  createInterface({ input: process.stdin }).on('line', async (line) => {
    let m: Request
    try { m = JSON.parse(line) } catch { return }
    if (!m.method) return
    if (m.id === undefined) return o.notified?.(m)
    const asked = m.params?.protocolVersion
    send({ jsonrpc: '2.0', id: m.id, result: m.method === 'initialize'
      ? { protocolVersion: typeof asked === 'string' && asked < NEWEST ? asked : NEWEST, capabilities,
        serverInfo: { name: 'volo', version: '1' }, ...o.instructions && { instructions: o.instructions } }
      : await o.answers?.[m.method]?.(m) ?? {} })
  })
  process.stdin.on('end', () => process.exit(0))
}
