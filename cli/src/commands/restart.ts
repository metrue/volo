import { spawnSync } from 'node:child_process'
import { readlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { resolveHarness } from '../adapters/index.js'
import { stopWorkers, type WorkerRecord } from '../servers/local.js'
import { newer, VERSION } from '../version.js'
import type { Io } from './command.js'
import { startDetached } from './detach.js'
import { OPTIONS, shown } from './up.js'

// A worker of an older volo, with its command line as ps shows it.
export type Older = WorkerRecord & { command: string }
export type Outcome = { done?: string; problem?: string; fix?: string }

// What "--permissions full" gave each harness up to volo 0.15, when volo still set permissions.
const FULL: Record<string, string[]> = {
  claude: ['--dangerously-skip-permissions'], codex: ['--dangerously-bypass-approvals-and-sandbox'], pi: [],
  cursor: ['--force', '--sandbox', 'disabled'],
}
// Since this version "up" takes a harness command, and leaves permissions to it; before, a worker was read-only unless told otherwise.
const HARNESS_COMMAND = '0.16.0'
const BEFORE = { ...OPTIONS, harness: { type: 'string' }, permissions: { type: 'string' } } as const

// The "volo up" arguments that start an older worker again as it was: the same harness command, name and folder, in
// the background, with no browser opened and no new conversation. A worker up to 0.36 recorded none of it, so it is
// read from its command line, where ps has dropped the quotes: an option value with a space in it does not survive.
export function again(w: Older, folder: (pid: number) => string | undefined = folderOf): { label: string; argv: string[] } | { why: string } {
  const line = w.command.split(/\s+/), up = line.indexOf('up', 1)
  const given = w.argv ?? (up > 0 ? line.slice(up + 1) : undefined)
  if (!given) return { why: 'it is not a "volo up": a session opened in a terminal is quit and opened again there' }
  const { values, tokens } = parseArgs({ args: given, options: BEFORE, allowPositionals: true, strict: false, tokens: true })
  const stray = tokens.flatMap((t) => t.kind === 'positional' ? [t.value]
    : t.kind === 'option' && !Object.hasOwn(BEFORE, t.name) ? [t.inlineValue ? `${t.rawName}=${t.value}` : t.rawName] : [])
  let command: string
  if (w.argv) command = stray[0] ?? ''
  else if (w.version && !newer(HARNESS_COMMAND, w.version)) command = shown(stray)
  else {
    if (values.permissions !== 'full') return { why: `it ran with --permissions ${values.permissions ?? 'read-only'}, which volo no longer sets` }
    try {
      const { adapter } = resolveHarness(String(stray[0] ?? values.harness))
      command = shown([adapter.command, ...FULL[adapter.harness]])
    } catch (e) { return { why: (e as Error).message } }
  }
  if (!command) return { why: 'its harness command is not known' }
  const ran = w.cwd ?? folder(w.pid)
  if (!ran) return { why: 'the folder it runs in is not known' }
  const cwd = w.cwd ?? resolve(ran, String(values.cwd ?? '.'))
  const kept = (['name', 'machine', 'turn-timeout'] as const).flatMap((k) => values[k] === undefined ? [] : [`--${k}`, String(values[k])])
  return { label: String(values.name ?? command), argv: [command, ...kept, '--cwd', cwd, '--no-open'] }
}

function folderOf(pid: number): string | undefined {
  try { return readlinkSync(`/proc/${pid}/cwd`) } catch { /* not Linux */ }
  const lsof = spawnSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' })
  return /^n(.+)$/m.exec(lsof.stdout ?? '')?.[1]
}

// A worker runs its harness once per message, so one with a child process is in a turn: the local server apart, which
// stays the child of the worker that started it.
function inTurn(pid: number): boolean {
  const children = spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)
  if (!children.length) return false
  const commands = spawnSync('ps', ['-o', 'command=', '-p', children.join(',')], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)
  return commands.some((c) => !/ (relay|serve) --background /.test(c))
}

// Starts the workers of an older volo again with this one, all together: they share the older local server, which
// stops only once the last of them has. Nothing is stopped unless every one of them can be started again.
export async function restart(io: Io, older: Older[], o: { serverStopped: () => Promise<boolean>
  start?: (argv: string[], io: Io) => Promise<number>; folder?: (pid: number) => string | undefined; inTurn?: (pid: number) => boolean }): Promise<Outcome> {
  const plans = older.map((w) => ({ w, plan: again(w, o.folder) }))
  const unknown = plans.flatMap(({ w, plan }) => 'why' in plan ? [`pid ${w.pid}: ${plan.why}`] : [])
  if (unknown.length) {
    return { problem: `workers of an older volo were not restarted:\n    ${unknown.join('\n    ')}`,
      fix: 'Stop them (Ctrl-C where they run, or kill the pids), then start them again with "volo up".' }
  }
  const busy = older.filter((w) => (o.inTurn ?? inTurn)(w.pid)).map((w) => w.pid)
  if (busy.length) {
    return { problem: `workers of an older volo are in a turn, so none was restarted (pids ${busy.join(', ')})`,
      fix: 'Run "volo doctor --fix" again when they are done.' }
  }
  const starts = plans.flatMap(({ plan }) => 'argv' in plan ? [plan] : [])
  const byHand = `Start them with:\n    ${starts.map((s) => `volo up ${shown(s.argv)}`).join('\n    ')}`
  io.stderr(`Starting ${starts.map((s) => s.label).join(', ')} again with volo ${VERSION}; their older server takes about half a minute to stop.\n`)
  const left = (await stopWorkers(older, io.sleep)).map((w) => w.pid)
  if (left.length) return { problem: `workers of an older volo did not stop (pids ${left.join(', ')})`, fix: `Kill them. ${byHand}` }
  if (!(await o.serverStopped())) {
    return { problem: 'the older local server still runs, with its workers stopped', fix: `Stop it where it runs ("volo serve"). ${byHand}` }
  }
  const failed: string[] = []
  for (const s of starts) {
    let said = ''
    const quiet: Io = { ...io, isTTY: false, stdout: () => {}, stderr: (text) => { said += text } }
    if (await (o.start ?? startDetached)(s.argv, quiet)) failed.push(`volo up ${shown(s.argv)}\n      ${said.trim().replace(/\n/g, '\n      ')}`)
  }
  if (failed.length) return { problem: `agents did not start again with volo ${VERSION}:\n    ${failed.join('\n    ')}`, fix: 'Start them with the commands above.' }
  return { done: `started again with volo ${VERSION}, in the background: ${starts.map((s) => s.label).join(', ')}` }
}
