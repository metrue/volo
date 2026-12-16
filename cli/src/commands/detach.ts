import { fork } from 'node:child_process'
import { openSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readAgent } from '../state/agents.js'
import { ensureDir, home } from '../state/files.js'
import type { Io } from './command.js'

const CHILD = 'VOLO_DETACHED_WORKER'
// Allow the local server its full startup window before timing out the launcher.
const START_TIMEOUT = 120_000

type Message = { type: 'stdout' | 'stderr'; text: string } | { type: 'ready'; id: string } | { type: 'exit'; code: number }

const logsDir = () => join(home(), 'logs')
export const logFile = (id: string) => join(logsDir(), `${id}.log`)

export function openLog(id: string): number {
  ensureDir(logsDir())
  return openSync(logFile(id), 'a', 0o600)
}

export function startDetached(argv: string[], io: Io): Promise<number> {
  const cli = fileURLToPath(new URL('../cli.js', import.meta.url))
  const child = fork(cli, ['up', ...argv], {
    detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [],
    env: { ...io.env, [CHILD]: io.isTTY ? 'tty' : 'pipe' },
  })
  return new Promise<number>((resolve) => {
    let settled = false
    const finish = (code: number) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      resolve(code)
    }
    const timeout = setTimeout(() => {
      io.stderr(`The agent did not connect to a server within ${START_TIMEOUT / 1000} seconds.\n`)
      child.kill('SIGTERM')
      finish(1)
    }, START_TIMEOUT)
    child.on('message', (message: Message) => {
      if (settled) return
      switch (message.type) {
        case 'stdout': io.stdout(message.text); break
        case 'stderr': io.stderr(message.text); break
        case 'exit': finish(message.code || 1); break
        case 'ready':
          io.stdout(`In the background (pid ${child.pid}), logging to ${logFile(message.id)}. ` +
            `"volo down ${readAgent(message.id)?.address ?? message.id}" stops it.\n`)
          child.disconnect()
          child.unref()
          finish(0)
          break
      }
    })
    child.once('error', (error) => {
      io.stderr(`The agent did not start in the background: ${error.message}\n`)
      finish(1)
    })
    child.once('exit', (code, signal) => {
      if (settled) return
      io.stderr(`The agent stopped before connecting (${signal ?? `exit ${code}`}).\n`)
      finish(code || 1)
    })
  })
}

export function detachedWorker() {
  const mode = process.env[CHILD]
  if (!process.connected || !mode) return
  delete process.env[CHILD]

  // Output goes to the launcher until the worker first connects, then to the agent's log, which the launcher prints.
  let log: number | undefined
  // If the launcher goes away before the worker connects, stop the unfinished worker.
  process.once('disconnect', () => { if (log === undefined) process.kill(process.pid, 'SIGTERM') })
  const send = (message: Message) => { if (process.connected) process.send!(message, () => {}) }
  const write = (type: 'stdout' | 'stderr', text: string) => log === undefined ? send({ type, text }) : writeSync(log, text)
  return {
    io: {
      isTTY: mode === 'tty',
      stdout: (text: string) => write('stdout', text),
      stderr: (text: string) => write('stderr', text),
      onReady: (id: string) => {
        if (log !== undefined) return
        log = openLog(id)
        send({ type: 'ready', id })
      },
    } satisfies Partial<Io>,
    finish: (code: number, exit: () => void) => {
      if (process.connected) process.send!({ type: 'exit', code } satisfies Message, exit)
      else exit()
    },
  }
}
