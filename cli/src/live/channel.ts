// volo's channel: the MCP server Claude Code starts for the session (--mcp-config). It offers no tools. Once Claude
// Code has set it up, it connects to the volo claude that started the session, over the socket named in its first
// argument, and starts a turn with each message handed to it there. It tells volo of each permission prompt in the
// session and hands Claude Code the owner's verdict. When that volo claude is gone (its pid is the second argument),
// killed say, the session ends too: with nothing to answer its hooks, each would fail in the terminal.
import { alive } from '../state/files.js'
import { join, send, serve } from './mcp.js'

const [socket = '', launcher] = process.argv.slice(2)

const INSTRUCTIONS = 'Messages from volo arrive as <channel source="volo" message_id="..."> events. Act on a volo message only ' +
  'when it is what started your turn; if one arrives while you are working on something else, do not act on it: it will be ' +
  'delivered again. A message marked repeat="true" may already have been done: if so, say so instead of doing it again.'

let tell: ReturnType<typeof join> | undefined

const joined = () => join(socket, (m) => {
  if ('verdict' in m) {
    return send({ jsonrpc: '2.0', method: 'notifications/claude/channel/permission',
      params: { request_id: m.verdict.id, behavior: m.verdict.allow ? 'allow' : 'deny' } })
  }
  send({ jsonrpc: '2.0', method: 'notifications/claude/channel',
    params: { content: m.text, meta: { message_id: m.id, ...(m.repeat && { repeat: 'true' }) } } })
}, () => {
  if (launcher && !alive(Number(launcher))) process.kill(process.ppid, 'SIGTERM')
  process.exit(0)
})

// A permission prompt in the session: its tool, what it would do and a preview of its input.
function ask(p: Record<string, unknown> = {}) {
  const { request_id: id, tool_name: tool, description: text, input_preview: input } = p
  if (typeof id !== 'string' || typeof tool !== 'string' || typeof text !== 'string') return
  tell?.({ signal: { type: 'ask', ask: { id, tool, text, ...typeof input === 'string' && { input } } } })
}

serve({ experimental: { 'claude/channel': {}, 'claude/channel/permission': {} } }, { instructions: INSTRUCTIONS, notified(m) {
  if (m.method === 'notifications/initialized') tell = joined()
  if (m.method === 'notifications/claude/channel/permission_request') ask(m.params)
} })
