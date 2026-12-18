// volo's hook in Cursor, for each event volo cursor hooks (--plugin-dir): it tells the volo cursor that started the
// session what happened, over the socket named in its argument, with only the fields volo uses, since Cursor's also
// carry the account's email. The stop hook stays connected: Cursor starts a turn with the text a stop hook returns as
// followup_message, so it is how a message goes in. It returns {} once volo lets it go or is gone, and never fails a turn.
import { connect } from 'node:net'
import { createInterface } from 'node:readline'

export const FIELDS = ['hook_event_name', 'conversation_id', 'generation_id', 'model', 'prompt', 'text', 'tool_name', 'tool_input',
  'status', 'transcript_path', 'workspace_roots'] as const
// volo shows a tool call in one line: a file's whole text, say, stays here.
const SHORT = 300
const shortened = (input: unknown) => input && typeof input === 'object' && !Array.isArray(input)
  ? Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, SHORT) : v])) : input

const answer = (o: object) => {
  process.stdout.write(`${JSON.stringify(o)}\n`)
  process.exit(0)
}

let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => { input += d })
process.stdin.on('end', () => {
  let hook: Record<string, unknown>
  try { hook = JSON.parse(input) as Record<string, unknown> } catch { return answer({}) }
  const stays = hook.hook_event_name === 'stop'
  if (!stays) setTimeout(() => answer({}), 5000).unref()
  const told = Object.fromEntries(FIELDS.filter((f) => f in hook).map((f) => [f, f === 'tool_input' ? shortened(hook[f]) : hook[f]]))
  const bridge = connect(process.argv[2] ?? '', () => {
    bridge.write(`${JSON.stringify({ hook: told })}\n`)
    if (!stays) bridge.end()
  })
  bridge.on('error', () => {})
  bridge.on('close', () => answer({}))
  createInterface({ input: bridge }).on('line', (line) => {
    let followup: unknown
    try { followup = (JSON.parse(line) as { followup?: unknown }).followup } catch { /* not volo's */ }
    answer(typeof followup === 'string' ? { followup_message: followup } : {})
  })
})
