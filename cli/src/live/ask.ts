// The tool a "volo up" turn of Claude Code asks permissions through (--permission-prompt-tool mcp__volo__ask): it tells
// the volo up running the turn of each prompt, over the socket named in its argument, and answers as the owner chose
// in the chat. A prompt waits as long as the turn may run; one never answered is never run.
import { toolArg } from '../adapters/progress.js'
import { join, serve, type Request } from './mcp.js'

const [socket = ''] = process.argv.slice(2)
const TOOL = { name: 'ask', description: 'Asks the owner, in the chat, for a permission.',
  inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } } } }

const waiting = new Map<string, (allow: boolean) => void>()
const tell = join(socket, (m) => { if ('verdict' in m) waiting.get(m.verdict.id)?.(m.verdict.allow) }, () => process.exit(0))

async function ask({ params }: Request) {
  const { tool_name: tool, input, tool_use_id: id } = (params?.arguments ?? {}) as Record<string, unknown>
  const allow = typeof tool === 'string' && typeof id === 'string' && await new Promise<boolean>((resolve) => {
    waiting.set(id, resolve)
    tell({ signal: { type: 'ask', ask: { id, tool, text: toolArg(input) ?? '', input: JSON.stringify(input) } } })
  })
  const answer = allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'The owner denied this from the chat.' }
  return { content: [{ type: 'text', text: JSON.stringify(answer) }] }
}

serve({ tools: {} }, { answers: { 'tools/list': () => ({ tools: [TOOL] }), 'tools/call': ask } })
