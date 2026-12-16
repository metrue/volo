import { randomUUID } from 'node:crypto'
import type { Adapter } from './index.js'
import { alone, refuse, rules } from './options.js'
import { oneLine, parseEvent, textOf, toolLine } from './progress.js'

export const pi: Adapter = {
  harness: 'pi',
  command: 'pi',
  permissions: { said: 'changes files and runs commands without asking; volo up \'pi --tools read,ls\' keeps it to reading',
    options: ['--tools', '-t', '--no-tools', '-nt', '--no-builtin-tools', '-nbt'] },
  rules: {
    ...rules(['-p', '--print', '--mode'], alone(refuse.volo)),
    '--session-id': { adopt: true },
    '--session': refuse.named('names a session by its file or part of its id', '--session-id <id>'),
    ...rules(['--continue', '-c', '--resume', '-r'], refuse.picks('--session-id <id>')),
    '--no-session': refuse.noSession,
    '--fork': refuse.named('starts a new session from another', '--session-id <id>'),
    ...rules(['--export', '--list-models', '-h', '--help', '-v', '--version'], refuse.prints),
    ...rules(['install', 'remove', 'uninstall', 'update', 'list', 'config', 'auth'], refuse.command),
  },
  takes: ['--provider', '--model', '--api-key', '--system-prompt', '--append-system-prompt', '--session-dir', '--name', '-n', '--models',
    '--tools', '-t', '--exclude-tools', '-xt', '--thinking', '--extension', '-e', '--skill', '--prompt-template', '--theme'],
  newSession: () => ({ sessionId: randomUUID(), started: false }),
  turn(session, text, options) {
    if (!session.sessionId) throw new Error('Pi session has no id')
    let reply = '', model: string | undefined, cwd: string | undefined
    return {
      command: pi.command,
      // --session-id creates a session it cannot find, so a started one, the agent's own or one it continues, is opened
      // with --session, which fails instead. When it finds the session in another folder, Pi asks on stdin whether to
      // fork it there: the blank line answers no, and Pi trims it off the message.
      args: ['-p', '--mode', 'json', session.started ? '--session' : '--session-id', session.sessionId, ...options],
      stdin: `\n${text}`,
      observe(line) {
        const event = parseEvent(line)
        if (event?.type === 'session' && typeof event.cwd === 'string') cwd = event.cwd
        if (event?.type === 'tool_execution_start') return [toolLine(event.toolName, event.args)]
        const message = event?.type === 'message_end' ? event.message as { role?: unknown; content?: unknown; model?: unknown } | null : null
        if (message?.role !== 'assistant') return []
        if (typeof message.model === 'string') model = message.model
        const said = textOf(message.content)
        if (!said) return []
        reply = said
        return [oneLine(said)]
      },
      cwd: () => cwd,
      async parse(r) {
        if (reply) return { reply, model }
        const elsewhere = r.stderr.split('\n').find((l) => l.startsWith('Session found in different project:'))
        throw new Error(elsewhere ? `${elsewhere}. Pi continues a session only there: run "volo up" in that folder`
          : `Pi returned no reply (exit ${r.exitCode})`)
      },
    }
  },
}
