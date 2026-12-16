import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'

export type RunResult = { exitCode: number | null; stdout: string; stderr: string
  timedOut: boolean; aborted?: true; spawnError?: string }

const MAX_OUTPUT = 1024 * 1024

function descendantsOf(root: number): number[] {
  const table = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' })
  if (table.status !== 0 || typeof table.stdout !== 'string') return []
  const children = new Map<number, number[]>()
  for (const line of table.stdout.split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number)
    if (Number.isInteger(pid) && Number.isInteger(ppid)) children.set(ppid, [...(children.get(ppid) ?? []), pid])
  }
  const found: number[] = []
  for (const queue = [root]; queue.length;) {
    for (const pid of children.get(queue.shift()!) ?? []) { found.push(pid); queue.push(pid) }
  }
  return found
}

export function harnessEnv(given: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...given }
  delete env.CLAUDECODE
  delete env.CLAUDE_CODE_ENTRYPOINT
  // Whoever messages the agent must not be able to ask it for volo's own credentials.
  for (const key of Object.keys(env)) if (key.startsWith('VOLO_')) delete env[key]
  return env
}

export function runProcess(command: string, args: string[],
  o: { cwd: string; stdin: string; timeoutMs: number; env?: NodeJS.ProcessEnv; killGraceMs?: number; signal?: AbortSignal
    onLine?: (line: string) => void }): Promise<RunResult> {
  const env = harnessEnv(o.env ?? process.env)
  return new Promise((resolve) => {
    let child: ChildProcess
    try {
      child = spawn(command, args, { cwd: o.cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (e) {
      resolve({ exitCode: null, stdout: '', stderr: '', timedOut: false, spawnError: (e as Error).message })
      return
    }
    const out = { stdout: [] as Buffer[], stderr: [] as Buffer[] }
    const size = { stdout: 0, stderr: 0 }
    let timedOut = false
    let aborted = false
    let killTimer: NodeJS.Timeout | undefined

    const collect = (key: 'stdout' | 'stderr') => (chunk: Buffer) => {
      const room = MAX_OUTPUT - size[key]
      if (room <= 0) return
      const part = chunk.subarray(0, room)
      out[key].push(part)
      size[key] += part.length
    }
    child.stdout!.on('data', collect('stdout'))
    if (o.onLine) createInterface({ input: child.stdout! }).on('line', (line) => { if (line) o.onLine!(line) })
    child.stderr!.on('data', collect('stderr'))

    // Harnesses such as Codex put their commands in new process groups, so the group kill alone misses them.
    // Descendants are remembered because once the child dies its orphans are reparented and ancestry is lost.
    const known = new Set<number>()
    const killGroup = (signal: NodeJS.Signals) => {
      if (child.exitCode === null && child.signalCode === null) for (const pid of descendantsOf(child.pid!)) known.add(pid)
      try { process.kill(-child.pid!, signal) } catch { /* group already gone */ }
      for (const pid of known) {
        if (pid <= 1 || pid === process.pid) continue
        try { process.kill(pid, signal) } catch { /* already gone */ }
      }
    }
    const timer = setTimeout(() => {
      if (aborted) return
      timedOut = true
      killGroup('SIGTERM')
      killTimer = setTimeout(() => killGroup('SIGKILL'), o.killGraceMs ?? 5000)
    }, o.timeoutMs)

    const stop = () => {
      if (settled || aborted || timedOut) return
      aborted = true
      killGroup('SIGTERM')
      killTimer = setTimeout(() => killGroup('SIGKILL'), o.killGraceMs ?? 5000)
    }
    let settled = false
    const finish = (r: Omit<RunResult, 'stdout' | 'stderr' | 'timedOut' | 'aborted'>) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearTimeout(killTimer)
      o.signal?.removeEventListener('abort', stop)
      if (timedOut || aborted) killGroup('SIGKILL')
      resolve({ ...r, stdout: Buffer.concat(out.stdout).toString('utf8'),
        stderr: Buffer.concat(out.stderr).toString('utf8'), timedOut, ...(aborted ? { aborted: true as const } : {}) })
    }
    child.on('error', (e) => finish({ exitCode: null, spawnError: e.message }))
    child.on('close', (code) => finish({ exitCode: code }))

    child.stdin!.on('error', () => { /* EPIPE: child exited before reading its input */ })
    child.stdin!.end(o.stdin)
    if (o.signal?.aborted) stop()
    else o.signal?.addEventListener('abort', stop, { once: true })
  })
}
