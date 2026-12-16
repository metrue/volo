import { rmSync } from 'node:fs'
import { open, readdir, readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Adapter } from './index.js'
import { refuse, rules, valuesOf } from './options.js'
import { oneLine, parseEvent, toolLine } from './progress.js'
import { isSessionId } from './session.js'

export function codexSessionId(jsonl: string): string {
  for (const line of jsonl.split('\n')) {
    const event = parseEvent(line)
    if (event?.type === 'thread.started' && typeof event.thread_id === 'string' && isSessionId(event.thread_id)) {
      return event.thread_id
    }
  }
  throw new Error('Codex session id not found: no thread.started event with a UUID thread_id in its --json output')
}

// Codex names its model only in its own record of the session, <CODEX_HOME>/sessions/<y>/<m>/<d>/rollout-<time>-<id>.jsonl,
// one turn_context line a turn. The record is in the folder of the day the session began, and can be many megabytes.
const records = new Map<string, string>()
export async function codexModel(id: string, home = process.env.CODEX_HOME || join(homedir(), '.codex')): Promise<string | undefined> {
  const sessions = join(home, 'sessions')
  const name = records.get(id) ?? (await readdir(sessions, { recursive: true }).catch(() => [])).find((n) => n.endsWith(`-${id}.jsonl`))
  if (!name) return undefined
  records.set(id, name)
  const file = await open(join(sessions, name))
  try {
    const { size } = await file.stat(), length = Math.min(size, 1024 * 1024)
    const { buffer } = await file.read(Buffer.allocUnsafe(length), 0, length, size - length)
    const context = buffer.toString('utf8').split('\n').reverse().filter((l) => l.includes('"turn_context"')).map(parseEvent)
      .find((e) => e?.type === 'turn_context')
    const model = (context?.payload as { model?: unknown } | undefined)?.model
    return typeof model === 'string' ? model : undefined
  } finally { await file.close() }
}

// Codex runs each command as `<shell> -lc '<command>'`; the progress log shows just the command.
function unwrapShell(command: string): string {
  const single = command.match(/^\S+ -l?c '([\s\S]*)'$/)
  if (single) return single[1].replaceAll(`'\\''`, `'`)
  const double = command.match(/^\S+ -l?c "([\s\S]*)"$/)
  return double ? double[1].replace(/\\(["\\$`])/g, '$1') : command
}

function progress(line: string): string[] {
  const event = parseEvent(line)
  const item = event?.item as Record<string, unknown> | undefined
  if (!item) return []
  if (event!.type === 'item.started') {
    if (item.type === 'command_execution' && typeof item.command === 'string') return [oneLine(`$ ${unwrapShell(item.command)}`)]
    if (item.type === 'mcp_tool_call') return [toolLine(`${item.server}.${item.tool}`, item.arguments)]
    return item.type === 'web_search' ? [toolLine('search', item)] : []
  }
  if (event!.type !== 'item.completed') return []
  if (item.type === 'agent_message' && typeof item.text === 'string' && item.text.trim()) return [oneLine(item.text)]
  if (item.type === 'file_change' && Array.isArray(item.changes))
    return [oneLine(`→ ${item.changes.map((c: { kind?: unknown; path?: unknown }) => `${c.kind} ${c.path}`).join(', ')}`)]
  return []
}

export const codex: Adapter = {
  harness: 'codex',
  command: 'codex',
  login: { status: ['login', 'status'], command: ['login'] },
  permissions: { said: 'runs read-only and does not ask; volo up \'codex -s workspace-write\' lets it change files in its folder',
    options: ['-s', '--sandbox', '--dangerously-bypass-approvals-and-sandbox'] },
  sandbox(options) {
    const mode = valuesOf(options, ['-s', '--sandbox']).at(-1)
    if (options.includes('--dangerously-bypass-approvals-and-sandbox')) return undefined
    if (mode === 'read-only') return mode
    if (mode !== 'workspace-write') return undefined
    const network = valuesOf(options, ['-c', '--config']).some((c) => /^sandbox_workspace_write\.network_access\s*=\s*true$/.test(c))
    return `${mode}, network ${network ? 'on' : 'off'}`
  },
  rules: {
    ...rules(['exec', 'e', '--json', '-o', '--output-last-message', '--skip-git-repo-check'], refuse.volo),
    resume: { adopt: true },
    '--last': refuse.picks('resume <id>'),
    fork: refuse.named('starts a new session from another', 'resume <id>'),
    '--ephemeral': refuse.noSession,
    '--worktree': refuse.leave('cannot continue a session, so every message after the first would fail'),
    ...rules(['-C', '--cd'], { refuse: 'sets the folder codex works in; give it to volo instead: volo up --cwd <folder>.' }),
    ...rules(['--search', '-a', '--ask-for-approval', '--no-alt-screen', '--cloud', '--env', '--no-daemon'],
      refuse.leave('is for interactive codex, and codex exec does not take it')),
    ...rules(['-h', '--help', '-V', '--version'], refuse.prints),
  },
  takes: ['-c', '--config', '--enable', '--disable', '--remote', '--remote-auth-token-env', '-i', '--image', '-m', '--model', '--local-provider',
    '-p', '--profile', '-s', '--sandbox', '--add-dir', '--thread-source', '--cyber-access-program', '--output-schema', '--color'],
  newSession: () => ({ started: false }),
  turn(session, text, options, scratchDir) {
    if (session.started && !session.sessionId) throw new Error('Codex session id missing, so the session cannot be resumed')
    const lastFile = join(scratchDir, 'last.txt')
    // A turn whose parse never runs (timeout) or fails before writing must not pick up the previous reply.
    rmSync(lastFile, { force: true })
    const common = ['--skip-git-repo-check', '--json', '-o', lastFile]
    // `exec resume` lists fewer options than `exec`, but applies those given before `resume` (observed live).
    return {
      command: codex.command,
      args: session.started
        ? ['exec', ...options, 'resume', ...common, session.sessionId!, '-']
        : ['exec', ...options, ...common, '-'],
      stdin: text,
      observe: progress,
      async parse(r) {
        const reply = await readFile(lastFile, 'utf8').then((s) => s.trim(), () => '')
        await rm(lastFile, { force: true })
        if (!reply) throw new Error(`Codex wrote no reply (exit ${r.exitCode})`)
        const sessionId = session.started ? session.sessionId! : codexSessionId(r.stdout)
        const model = await codexModel(sessionId).catch(() => undefined)
        return { reply, sessionId, model }
      },
    }
  },
}
