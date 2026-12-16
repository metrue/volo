import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { expect } from 'vitest'
import type { AgentStatus } from '../../src/protocol/types.js'

export const cli = fileURLToPath(new URL('../../dist/cli.js', import.meta.url))

// The suite may itself run inside a Claude Code session; its variables would leak into the harnesses under test.
export const plainEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE')))

export { pause }
export const until = async (met: () => boolean | Promise<boolean>, ms: number) => {
  for (const end = Date.now() + ms; ; await pause(300)) {
    if (await met()) return true
    if (Date.now() >= end) return false
  }
}

// The built CLI (npm run build -w cli) in a folder of its own, with its own VOLO_HOME and a local server on a port of
// its own.
export function scratch(name: string, timeoutMs: number) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), `volo-live-${name}-`)), home = join(root, 'home')
  const env: NodeJS.ProcessEnv = { ...plainEnv(), VOLO_HOME: home,
    VOLO_SERVER_PORT: String(20000 + Math.floor(Math.random() * 12000)) }
  let server: ChildProcess | undefined
  return {
    root, home, env,
    // Never the synchronous kind: what the server and the workers print is read on this process's event loop.
    volo: (...args: string[]) => new Promise<{ status: number; stdout: string; stderr: string }>((done) =>
      execFile(process.execPath, [cli, ...args], { env, encoding: 'utf8', timeout: timeoutMs }, (error, stdout, stderr) =>
        done({ status: error ? Number(error.code) || 1 : 0, stdout: stdout.trim(), stderr: stderr.trim() }))),
    async start() {
      expect(existsSync(cli), 'build the CLI first: npm run build -w cli').toBe(true)
      const child = server = spawn(process.execPath, [cli, 'serve'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
      await new Promise<void>((resolve, reject) => {
        child.stdout!.on('data', (d) => String(d).includes('Server running') && resolve())
        child.on('exit', (code) => reject(new Error(`the local server exited (${code})`)))
      })
    },
    stop() {
      server?.kill('SIGINT')
      rmSync(root, { recursive: true, force: true })
    },
  }
}

// Agents under volo up on a scratch's server, each in a folder of its own under the scratch, on the machine "live", running
// harness unless told otherwise. logs holds what each printed.
export function agents({ root, env, volo }: ReturnType<typeof scratch>, harness: string) {
  const running: ChildProcess[] = [], logs: Record<string, string> = {}
  const folder = (name: string) => join(root, name)
  return {
    folder, logs, running,
    // A room waits only for agents that are online, and "agent:" is printed before the worker has connected.
    async up(name: string, command = harness, cwd = folder(name)): Promise<ChildProcess> {
      mkdirSync(cwd, { recursive: true })
      const child = spawn(process.execPath, [cli, 'up', command, '--watch', '--name', name, '--machine', 'live', '--cwd', cwd, '--no-open'],
        { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      running.push(child)
      logs[name] = ''
      await new Promise<void>((resolve, reject) => {
        const seen = (d: Buffer) => { logs[name] += d; if (logs[name].includes('agent:')) resolve() }
        child.stdout!.on('data', seen)
        child.stderr!.on('data', seen)
        child.on('exit', (code) => reject(new Error(`volo up exited (${code}): ${logs[name].slice(-400)}`)))
      })
      expect(await until(async () => new RegExp(`^${name}@live\\s.*\\bonline\\b`, 'm').test((await volo('ls')).stdout), 30_000),
        `${name} never came online`).toBe(true)
      return child
    },
    // The worker and the harness it runs, as when a laptop's lid closes on a turn.
    cut(child: ChildProcess) { try { process.kill(-child.pid!, 'SIGKILL') } catch { /* already gone */ } },
  }
}

export type Row = { id: string; text: string; status: string; origin?: string; reply?: string; error?: string }
const quote = (w: string) => `'${w.replaceAll("'", `'\\''`)}'`

// Sessions under volo in the panes of a tmux server of the suite's own, each an agent named as its pane, on the machine
// "live", of a scratch's server.
export function panes({ home, env, volo }: ReturnType<typeof scratch>, server: string) {
  const tmux = (...args: string[]) => execFileSync('tmux', ['-L', server, ...args], { env, encoding: 'utf8' })
  let token: string | undefined
  const owner = () => ({ Authorization: `Bearer ${token ??= /^OWNER_TOKEN=(\S+)$/m.exec(readFileSync(join(home, 'relay', 'owner.env'), 'utf8'))![1]}` })
  const workers = `localhost:${env.VOLO_SERVER_PORT}/d/workers`
  // What the chat shows of a session: its last messages, from the server's feed, and its status.
  const seen = (s: string) => {
    const ws = new WebSocket(`ws://${workers}/${s}-live/feed`, { headers: owner() } as never)
    return new Promise<{ messages: Row[]; status?: AgentStatus }>((resolve, reject) => {
      ws.onmessage = (m) => { resolve(JSON.parse(String(m.data))); ws.close() }
      ws.onerror = () => reject(new Error(`the feed of ${s} did not open`))
    })
  }
  return {
    tmux,
    pane: (s: string) => tmux('capture-pane', '-p', '-J', '-t', s),
    send: (s: string, text: string) => volo('send', `${s}@live`, text),
    log: (s: string) => readFileSync(join(home, 'logs', `${s}-live.log`), 'utf8'),
    status: async (s: string) => (await volo('ls', `${s}@live`)).stdout,
    // volo with these words in a new pane working in dir; the pane stays, with volo's exit code in it.
    run(s: string, dir: string, words: string[]) {
      tmux('new-session', '-d', '-s', s, '-x', '200', '-y', '60', '-c', dir,
        `${[process.execPath, cli, '--name', s, '--machine', 'live', ...words].map(quote).join(' ')}; echo EXIT=$?; sleep 3600`)
    },
    async type(s: string, text: string) {
      tmux('send-keys', '-t', s, '-l', text)
      await pause(300)
      tmux('send-keys', '-t', s, 'Enter')
    },
    feed: async (s: string) => (await seen(s)).messages,
    asks: async (s: string) => (await seen(s)).status?.asks ?? [],
    // The owner's answer to a permission prompt, as the chat sends it.
    decide: async (s: string, ask: string, allow: boolean) => (await fetch(`http://${workers}/${s}-live/asks/${ask}`,
      { method: 'POST', headers: { ...owner(), 'Content-Type': 'application/json' }, body: JSON.stringify({ allow }) })).status,
  }
}
