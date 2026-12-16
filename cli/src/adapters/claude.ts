import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { RunResult } from '../process.js'
import { config } from '../live/mcp.js'
import type { Adapter } from './index.js'
import { alone, refuse, rules, valuesOf } from './options.js'
import { oneLine, parseEvent, toolLine } from './progress.js'

function reply(json: Record<string, unknown> | undefined, r: RunResult): string {
  if (!json) {
    const out = (r.stdout.trim() || r.stderr.trim()).slice(0, 200)
    throw new Error(`Claude Code returned no result (exit ${r.exitCode})${out ? `: ${out}` : ''}`)
  }
  if (json.is_error) {
    const detail = typeof json.result === 'string' && json.result ? json.result : json.subtype ?? 'unknown error'
    throw new Error(`Claude Code reported an error: ${detail}`)
  }
  if (typeof json.result !== 'string') throw new Error(`Claude Code output has no result (exit ${r.exitCode})`)
  return json.result
}

export const claude: Adapter = {
  harness: 'claude',
  command: 'claude',
  login: { status: ['auth', 'status', '--text'], command: ['auth', 'login'] },
  permissions: { said: 'asks you in the chat before it does what its settings do not allow',
    options: ['--permission-mode', '--dangerously-skip-permissions', '--allowedTools', '--allowed-tools', '--disallowedTools', '--permission-prompt-tool',
      '--permission-prompts'] },
  sandbox(options, cwd) {
    const on = valuesOf(options, ['--settings']).some((given) => {
      try {
        return JSON.parse(given.trimStart().startsWith('{') ? given : readFileSync(resolve(cwd, given), 'utf8')).sandbox?.enabled === true
      } catch { return false }
    })
    return on ? 'shell commands' : undefined
  },
  rules: {
    ...rules(['-p', '--print', '--output-format', '--input-format'], alone(refuse.volo)),
    ...rules(['--resume', '-r'], { adopt: true }),
    ...rules(['--continue', '-c', '--from-pr'], refuse.picks('--resume <id>')),
    '--session-id': refuse.named('is set by volo', '--resume <id>'),
    '--fork-session': refuse.leave('starts a new session on every message'),
    '--no-session-persistence': refuse.noSession,
    ...rules(['--worktree', '-w'], refuse.unnamedWorktree),
    ...rules(['--tmux', '--remote-control', '--ide', '--teleport'], refuse.terminal),
    ...rules(['--bg', '--background'], alone(refuse.terminal)),
    ...rules(['--desktop', '--cloud', '--environment'], alone(refuse.elsewhere)),
    ...rules(['-h', '--help', '-v', '--version'], refuse.prints),
    ...rules(['accept-program', 'agents', 'attach', 'auth', 'auto-mode', 'doctor', 'gateway', 'import', 'install', 'kill', 'logs',
      'mcp', 'plugin', 'plugins', 'purge', 'respawn', 'rm', 'setup-token', 'stop', 'ultrareview', 'update', 'upgrade'], refuse.command),
  },
  takes: ['--add-dir', '--agent', '--agents', '--allowedTools', '--allowed-tools', '--append-system-prompt', '--autocompact', '--betas',
    '--debug-file', '--disallowedTools', '--disallowed-tools', '--effort', '--fallback-model', '--file', '--json-schema', '--max-budget-usd',
    '--mcp-config', '--model', '-n', '--name', '--permission-mode', '--permission-prompt-tool', '--permission-prompts', '--plugin-dir',
    '--plugin-url', '--remote-control-session-name-prefix', '--setting-sources', '--settings', '--system-prompt', '--system-prompt-snapshot',
    '--tools'],
  newSession: () => ({ sessionId: randomUUID(), started: false }),
  ask(socket, options) {
    if (options.some((o) => /^--permission-prompt(s|-tool)(=|$)/.test(o))) return []
    return ['--mcp-config', config(fileURLToPath(new URL('../live/ask.js', import.meta.url)), socket), '--permission-prompt-tool', 'mcp__volo__ask']
  },
  turn(session, text, options) {
    if (!session.sessionId) throw new Error('Claude Code session has no id')
    let result: Record<string, unknown> | undefined, model: string | undefined, cwd: string | undefined
    return {
      command: claude.command,
      args: ['-p', '--output-format', 'stream-json', '--verbose', session.started ? '--resume' : '--session-id', session.sessionId, ...options],
      stdin: text,
      observe(line) {
        const event = parseEvent(line)
        if (event?.type === 'result') result = event
        if (event?.type === 'system' && event.subtype === 'init' && typeof event.cwd === 'string') cwd = event.cwd
        const message = event?.type === 'assistant' ? event.message as { content?: unknown; model?: unknown } | null : null
        // A subagent's messages carry the tool call they answer, and often another model.
        if (typeof message?.model === 'string' && !event!.parent_tool_use_id) model = message.model
        const content = message?.content
        if (!Array.isArray(content)) return []
        return content.flatMap((c) => c?.type === 'tool_use' ? [toolLine(c.name, c.input)]
          : c?.type === 'text' && typeof c.text === 'string' && c.text.trim() ? [oneLine(c.text)] : [])
      },
      cwd: () => cwd,
      parse: async (r) => ({ reply: reply(result, r), model }),
    }
  },
}
