import { realpathSync } from 'node:fs'
import { STOP_MS, stopWorkers, workerRecords, type WorkerRecord } from '../servers/local.js'
import { readAgent } from '../state/agents.js'
import { alive } from '../state/files.js'
import { agentId, parseOptions, Refusal, UsageError, type Io } from './command.js'

// volo down [<name@machine>] [--all]: takes agents on this machine offline, this folder's by default. Each keeps its name,
// pages and conversation for the next "volo up".
export async function down(argv: string[], io: Io): Promise<number> {
  const { values, positionals } = parseOptions(argv, { all: { type: 'boolean' } }, true)
  if (positionals.length > 1 || (values.all && positionals.length)) throw new UsageError('down takes one address, or --all')
  const [address] = positionals
  const running = runningWorkers()
  let chosen: WorkerRecord[]
  if (address) chosen = upWorkersOf(agentId(address), running)
  else {
    const here = realpathSync(process.cwd())
    chosen = running.filter((w) => w.argv && (values.all || w.cwd === here))
  }
  if (!chosen.length) {
    io.stdout(address ? `${address} does not run on this machine.\n` : values.all ? 'No agent runs on this machine.\n'
      : 'No agent runs in this folder; "volo down <name@machine>" or "volo down --all" stop others.\n')
    return 0
  }
  const left = await stopWorkers(chosen, io.sleep)
  for (const w of chosen.filter((w) => !left.includes(w))) {
    io.stdout(`${addressOf(w)} is offline; "volo up" in ${w.cwd} brings it back.\n`)
  }
  if (!left.length) return 0
  io.stderr(`Did not stop within ${STOP_MS / 1000} s: ${left.map((w) => `${addressOf(w)} (pid ${w.pid})`).join(', ')}\n`)
  return 1
}

// Takes the agent offline before "volo rm" removes it, so no process keeps serving an agent that is gone.
export async function downFor(id: string, io: Io): Promise<void> {
  const left = await stopWorkers(upWorkersOf(id, runningWorkers()), io.sleep)
  if (left.length) throw new Refusal(`${addressOf(left[0])} did not stop (pid ${left[0].pid}); kill it, then run this again.`)
}

const runningWorkers = () => workerRecords().filter((w) => alive(w.pid))
const addressOf = (w: WorkerRecord) => (w.id && readAgent(w.id)?.address) ?? `pid ${w.pid}`

// The workers of "volo up" serving the agent; a session opened in a terminal records no start, and is quit there.
function upWorkersOf(id: string, running: WorkerRecord[]): WorkerRecord[] {
  const mine = running.filter((w) => w.id === id)
  const session = readAgent(id)
  if (session?.live && mine.some((w) => !w.argv)) throw new Refusal(`${session.address} is a session open in a terminal; quit it there.`)
  return mine.filter((w) => w.argv)
}
