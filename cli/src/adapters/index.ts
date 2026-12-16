import { runProcess, type RunResult } from '../process.js'
import { HARNESS_NAMES, HARNESSES, isHarness, type Harness } from '../protocol/types.js'
import { claude } from './claude.js'
import { codex } from './codex.js'
import { cursor } from './cursor.js'
import { pi } from './pi.js'
import type { Rule } from './options.js'
import { checkSessionId } from './session.js'

export type Session = { sessionId?: string; started: boolean }
export type Turn = { command: string; args: string[]; stdin: string
  // Sees every stdout line as it arrives and returns the progress lines to show for it.
  observe(line: string): string[]
  // The folder the harness says it works in, once it has said: a worktree it made, say, rather than the agent's folder.
  cwd?(): string | undefined
  parse(r: RunResult): Promise<{ reply: string; sessionId?: string; model?: string }> }
export interface Adapter {
  harness: Harness
  command: string
  rules: Record<string, Rule>
  // The options that take a value, besides those with a rule: the word after one is never read as an option.
  takes: string[]
  newSession(): Session
  turn(session: Session, text: string, options: string[], scratchDir: string): Turn
  // The options that send the harness's permission prompts to volo, over the socket, rather than refusing them; none
  // when the options given already decide how they are answered.
  ask?(socket: string, options: string[]): string[]
  // Its own command that prints "Not logged in" when it is not, and the one that logs it in.
  login?: { status: string[]; command: string[] }
  // What it does without asking, unless one of these options says otherwise.
  permissions: { said: string; options: string[] }
  // What these options set its own sandbox to, in a few words; nothing when they turn none on.
  sandbox?(options: string[], cwd: string): string | undefined
}

// A harness with no such command, or one that does not answer, is taken to be logged in.
export async function loginNeeded(a: Adapter, env: NodeJS.ProcessEnv, cwd: string): Promise<string | null> {
  if (!a.login) return null
  const r = await runProcess(a.command, a.login.status, { cwd, stdin: '', timeoutMs: 5_000, env })
  return /not logged in/i.test(`${r.stdout}\n${r.stderr}`)
    ? `${HARNESS_NAMES[a.harness]} is not logged in, so its agents cannot answer yet. Log it in with: ${[a.command, ...a.login.command].join(' ')}`
    : null
}

export function permissionsSaid(a: Adapter, options: string[]): string | null {
  const decided = options.some((o) => a.permissions.options.includes(o.split('=', 1)[0]))
  return decided ? null : `${HARNESS_NAMES[a.harness]} ${a.permissions.said}.`
}

// Session ids go into argv, and Codex's comes from harness output, so both directions are checked here.
function guarded(a: Adapter): Adapter {
  return { ...a, turn(session, text, options, scratchDir) {
    checkSessionId(a.harness, session.sessionId)
    const t = a.turn(session, text, options, scratchDir)
    return { ...t, async parse(r) {
      const p = await t.parse(r)
      checkSessionId(a.harness, p.sessionId)
      return p
    } }
  } }
}

const adapters: Record<Harness, Adapter> = { claude: guarded(claude), codex: guarded(codex), pi: guarded(pi), cursor: guarded(cursor) }

const aliases = new Map<string, Harness>([
  ['claude-code', 'claude'],
  ['codex-cli', 'codex'],
  ['pi-mono', 'pi'],
  ['agent', 'cursor'],
])
for (const { command, harness } of Object.values(adapters)) {
  if (command !== harness) aliases.set(command, harness)
}

function unknownHarness(input: string): Error {
  return new Error(`Unknown harness ${JSON.stringify(input)} (expected claude, codex, pi or cursor)`)
}

export function getAdapter(harness: string): Adapter {
  if (!isHarness(harness)) throw unknownHarness(harness)
  return adapters[harness]
}

function differsByOneEdit(a: string, b: string): boolean {
  if (a.length > b.length) return differsByOneEdit(b, a)
  const extra = b.length - a.length
  if (extra > 1) return false

  let index = 0
  while (index < a.length && a[index] === b[index]) index++
  if (extra === 1) return a.slice(index) === b.slice(index + 1)
  return index < a.length && a.slice(index + 1) === b.slice(index + 1)
}

export function resolveHarness(input: string): { adapter: Adapter; corrected: boolean } {
  const name = input.trim().toLowerCase().replaceAll('_', '-')
  const harness = isHarness(name) ? name : aliases.get(name)
  if (harness) return { adapter: adapters[harness], corrected: false }

  // Keep short unknown inputs such as "c" and "pu" from launching an agent.
  const matches = HARNESSES.filter((candidate) =>
    (name.length >= 3 && candidate.startsWith(name)) || (name.length >= 4 && differsByOneEdit(name, candidate)))
  if (matches.length === 1) return { adapter: adapters[matches[0]], corrected: true }
  if (matches.length > 1) throw new Error(`${JSON.stringify(input)} matches more than one harness: ${matches.join(', ')}`)
  throw unknownHarness(input)
}
