import { closeSync, existsSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { listAgents } from '../state/agents.js'
import { agentId, parseOptions, Refusal, UsageError, type Io } from './command.js'
import { logFile } from '../state/agents.js'

const POLL_MS = 300

// volo logs [<name@machine>] [-f] [-n <lines>]: the end of the log an agent writes while it runs in the background or
// as a session opened in a terminal, this folder's agent by default. -f keeps printing what is added, until Ctrl-C.
export async function logs(argv: string[], io: Io): Promise<number> {
  const { values, positionals } = parseOptions(argv, { follow: { type: 'boolean', short: 'f' }, lines: { type: 'string', short: 'n', default: '50' } }, true)
  const lines = Number(values.lines)
  if (positionals.length > 1 || !Number.isInteger(lines) || lines < 0) throw new UsageError('logs takes one address, and -n a number of lines')
  const [address = here()] = positionals
  const path = logFile(agentId(address))
  if (!existsSync(path)) {
    throw new Refusal(`${address} has no log on this machine. An agent writes one when "volo up" runs it in the background; with --watch its steps are in that terminal.`)
  }
  const fd = openSync(path, 'r')
  try {
    const at = fstatSync(fd).size
    io.stdout(lastLines(fd, at, lines))
    if (values.follow) await follow(fd, at, io)
    return 0
  } finally { closeSync(fd) }
}

// The address of the one agent saved for this folder.
function here(): string {
  const cwd = realpathSync(process.cwd())
  const agents = listAgents().filter((a) => a.cwd === cwd).map((a) => a.address)
  if (agents.length === 1) return agents[0]
  throw new Refusal(agents.length ? `This folder has ${agents.length} agents: ${agents.join(', ')}. Run "volo logs <name@machine>" for one of them.`
    : 'No agent was started in this folder; "volo logs <name@machine>" shows another one\'s log.')
}

const read = (fd: number, from: number, to: number) => {
  const buffer = Buffer.alloc(to - from)
  return buffer.toString('utf8', 0, readSync(fd, buffer, 0, buffer.length, from))
}

// Read from the end in growing pieces, so a long log costs what its last lines do. A line still being written counts.
function lastLines(fd: number, end: number, lines: number): string {
  let rows: string[] = []
  for (let from = end, size = 64 * 1024; from > 0 && rows.length <= lines; size *= 2) {
    from = Math.max(0, end - size)
    rows = read(fd, from, end).match(/[^\n]*\n|[^\n]+$/g) ?? []
  }
  return lines ? rows.slice(-lines).join('') : ''
}

// Prints what the file gains after `at`, until the signal.
export async function follow(fd: number, at: number, io: Io, signal?: AbortSignal): Promise<void> {
  while (!signal?.aborted) {
    const size = fstatSync(fd).size
    if (size > at) {
      io.stdout(read(fd, at, size))
      at = size
    }
    await (io.sleep ?? sleep)(POLL_MS)
  }
}
