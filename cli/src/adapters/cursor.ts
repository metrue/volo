import type { Adapter } from './index.js'
import { alone, refuse, rules, valuesOf } from './options.js'
import { oneLine, parseEvent, textOf, toolLine } from './progress.js'

export const cursor: Adapter = {
  harness: 'cursor',
  command: 'cursor-agent',
  login: { status: ['status'], command: ['login'] },
  sandbox: (options) => valuesOf(options, ['--sandbox']).at(-1) === 'enabled' ? 'enabled' : undefined,
  permissions: { said: 'changes files and runs commands without asking; volo up \'cursor-agent --mode plan\' keeps it to reading',
    options: ['--mode', '--plan', '--force', '-f', '--yolo'] },
  rules: {
    ...rules(['-p', '--print', '--output-format'], alone(refuse.volo)),
    '--trust': refuse.volo,
    '--resume': { adopt: true },
    '--continue': refuse.picks('--resume <id>'),
    ...rules(['--worktree', '-w'], refuse.unnamedWorktree),
    ...rules(['--list-models', '-h', '--help', '-v', '--version'], refuse.prints),
    ...rules(['persist', 'install-shell-integration', 'uninstall-shell-integration', 'login', 'logout', 'mcp', 'plugin', 'worker',
      'status', 'whoami', 'models', 'team', 'bedrock', 'about', 'update', 'create-chat', 'generate-rule', 'rule', 'help'], refuse.command),
  },
  takes: ['--api-key', '-H', '--header', '-e', '--endpoint', '--mode', '--model', '--sandbox', '--workspace', '--add-dir', '--plugin-dir',
    '--worktree-base'],
  newSession: () => ({ started: false }),
  turn(session, text, options) {
    if (session.started && !session.sessionId) throw new Error('Cursor session id missing, so the session cannot be resumed')
    // Without --trust, a run in a folder Cursor has not seen stops at a question no one can answer.
    const args = ['--print', '--output-format', 'stream-json', '--trust', ...options]
    if (session.started) args.push('--resume', session.sessionId!)
    let result: Record<string, unknown> | undefined, model: string | undefined, cwd: string | undefined
    // result.result joins every assistant message with no separator; like the other harnesses, the reply is the answer
    // after the last tool call, and the narration before it stays in the progress log.
    let answer: string[] = []
    return {
      command: cursor.command,
      args,
      stdin: text,
      observe(line) {
        const event = parseEvent(line)
        if (event?.type === 'result') result = event
        if (event?.type === 'system' && typeof event.model === 'string') model = event.model
        if (event?.type === 'system' && typeof event.cwd === 'string') cwd = event.cwd
        if (event?.type === 'assistant') {
          const reply = textOf((event.message as { content?: unknown } | undefined)?.content)
          if (!reply) return []
          answer.push(reply)
          return [oneLine(reply)]
        }
        if (event?.type === 'tool_call' && event.subtype === 'started') {
          answer = []
          const call = Object.entries((event.tool_call as Record<string, { args?: unknown }> | undefined) ?? {})[0]
          if (call) return [toolLine(call[0].replace(/ToolCall$/, ''), call[1]?.args)]
        }
        return []
      },
      cwd: () => cwd,
      async parse(r) {
        if (r.exitCode !== 0) {
          if (/authentication required|api key is invalid/i.test(r.stderr)) {
            throw new Error('Cursor CLI requires authentication. Run "cursor-agent login" or set CURSOR_API_KEY.')
          }
          throw new Error(`Cursor CLI failed (exit ${r.exitCode})`)
        }
        if (result?.is_error !== false) {
          throw new Error('Cursor CLI did not return a successful result')
        }
        const reply = answer.join('\n\n').trim() || (typeof result.result === 'string' ? result.result.trim() : '')
        if (!reply) throw new Error('Cursor CLI returned an empty reply')
        if (typeof result.session_id !== 'string') throw new Error('Cursor CLI did not return a session id')
        if (session.started && result.session_id !== session.sessionId) throw new Error('Cursor CLI did not resume the expected session')
        return { reply, sessionId: result.session_id, model }
      },
    }
  },
}
