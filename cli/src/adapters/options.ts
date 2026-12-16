import type { Adapter } from './index.js'
import { checkSessionId } from './session.js'

// An option of the harness command that volo does not pass on as written. One that names a session is adopted: the
// agent continues that session. Any other is refused, with the reason; a bare one only when given no value. With one
// marked alone, the harness opens no session in this terminal, so volo <harness> runs it as typed and joins nothing.
type Refused = { refuse: string; bare?: true; alone?: true }
export type Rule = { adopt: true } | Refused
const leave = (why: string): Refused => ({ refuse: `${why}; leave it out of the harness command.` })
const named = (why: string, how: string): Refused => ({ refuse: `${why}; to continue a session, name it: ${how}.` })
export const alone = (rule: Refused): Refused => ({ ...rule, alone: true })
export const refuse = {
  leave, named,
  volo: leave("would change how volo runs each message in the agent's one conversation"),
  terminal: leave('is for an interactive session, and volo runs the harness without one'),
  elsewhere: leave('hands the session to another app or to the cloud'),
  prints: alone(leave('prints something and exits, so no message would get a reply')),
  command: alone(leave("is one of the harness's commands, not a session")),
  noSession: leave('keeps no session, so every message after the first would fail'),
  picks: (how: string) => named('picks a session by itself', how),
  unnamedWorktree: { refuse: 'with no name makes a new worktree for every message; name it: --worktree <name>.', bare: true } satisfies Rule,
}
// Every value the options give for one of these names, as "--name value" or "--name=value".
export const valuesOf = (options: string[], names: string[]): string[] => options.flatMap((word, i) => {
  const [name, value] = word.split(/=(.*)/s)
  return names.includes(name) ? [value ?? options[i + 1] ?? ''] : []
})
export const rules = (names: string[], rule: Rule) => Object.fromEntries(names.map((n) => [n, rule]))
// The rule for a word of the harness command: an option, or the first other word, where a harness reads a subcommand.
// Never for the value of an option the adapter knows to take one.
export const ruleFor = (a: Adapter, word: string, first: boolean): Rule | undefined => {
  const name = word.startsWith('-') ? word.split('=', 1)[0] : word
  return (word.startsWith('-') || first) && Object.hasOwn(a.rules, name) ? a.rules[name] : undefined
}

// Returns the options volo passes on and the session one of them names, or throws for one that cannot work.
export function checkOptions(a: Adapter, options: string[]): { options: string[]; sessionId?: string } {
  const passed: string[] = []
  let sessionId: string | undefined, words = 0
  for (let i = 0; i < options.length; i++) {
    const word = options[i], eq = word.startsWith('-') ? word.indexOf('=') : -1
    const name = eq > 0 ? word.slice(0, eq) : word
    const rule = ruleFor(a, word, !word.startsWith('-') && !words++)
    if (!rule) {
      passed.push(word)
      if (a.takes.includes(word) && i + 1 < options.length) passed.push(options[++i])
      continue
    }
    const next = options[i + 1]
    const value = eq > 0 ? word.slice(eq + 1) : next !== undefined && !next.startsWith('-') ? next : undefined
    if ('adopt' in rule) {
      if (!value) throw new Error(`${name} needs the id of the session to continue: ${name} <id>`)
      checkSessionId(a.harness, value)
      sessionId = value
      if (eq < 0) i++
    } else if (rule.bare && value) passed.push(word)
    else throw new Error(`${name} ${rule.refuse}`)
  }
  return { options: passed, sessionId }
}
