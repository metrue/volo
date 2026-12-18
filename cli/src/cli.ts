#!/usr/bin/env node
// bin/volo runs this file. The shebang is for the links that installers before bin/volo made straight to it.
import { realpathSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { guarded, USAGE, type Command, type Io } from './commands/command.js'
import { chat } from './commands/chat.js'
import { detachedWorker } from './commands/detach.js'
import { doctor } from './commands/doctor.js'
import { down } from './commands/down.js'
import { harnessAt, live } from './commands/live.js'
import { login } from './commands/login.js'
import { logout } from './commands/logout.js'
import { logs } from './commands/logs.js'
import { ls } from './commands/ls.js'
import { rm } from './commands/rm.js'
import { room } from './commands/room.js'
import { rotate } from './commands/rotate.js'
import { send } from './commands/send.js'
import { serve } from './commands/serve.js'
import { slack } from './commands/slack.js'
import { up } from './commands/up.js'
import { uninstall } from './commands/uninstall.js'
import { update } from './commands/update.js'
import { VERSION } from './version.js'

async function version(_argv: string[], io: Io): Promise<number> {
  io.stdout(`${VERSION}\n`)
  return 0
}

const commands: Record<string, Command> = { up: guarded(up), relay: guarded(serve), login: guarded(login), logout: guarded(logout),
  down: guarded(down), logs: guarded(logs), ls: guarded(ls), send: guarded(send), rotate: guarded(rotate), rm: guarded(rm), room: guarded(room), chat: guarded(chat),
  serve: guarded(serve), slack: guarded(slack), doctor: guarded(doctor), update, uninstall: guarded(uninstall), '--version': version }

export async function main(argv: string[], io: Io): Promise<number> {
  const [name, ...rest] = argv
  const command = name !== undefined && Object.hasOwn(commands, name) ? commands[name] : undefined
  if (command) return command(rest, io)
  if (harnessAt(argv) >= 0) return guarded(live)(argv, io)
  io.stderr(USAGE)
  return 2
}

export function settle(argv: string[], code: number): void {
  // up and volo claude must exit: an abandoned long-poll fetch would keep the process alive after shutdown.
  if (argv[0] === 'up' || harnessAt(argv) >= 0) process.exit(code)
  // Others end on their own; process.exit could cut off output still flowing into a pipe.
  process.exitCode = code
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const argv = process.argv.slice(2)
  const background = detachedWorker()
  const finish = (code: number) => background ? background.finish(code, () => settle(argv, code)) : settle(argv, code)
  // A write to a closed terminal fails asynchronously; unhandled, it would crash up before its turn is stopped.
  process.stderr.on('error', () => {})
  const io: Io = {
    stdout: (s) => process.stdout.write(s), stderr: (s) => process.stderr.write(s),
    isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY), env: process.env,
    promptSecret: async (q) => {
      process.stderr.write(`${q} `)
      const muted = new Writable({ write: (_c, _e, done) => done() })
      const r = createInterface({ input: process.stdin, output: muted, terminal: true })
      try { return await r.question('') } finally { r.close(); process.stderr.write('\n') }
    },
    ask: async (q) => {
      const r = createInterface({ input: process.stdin, output: process.stderr })
      try { return await r.question(`${q} `) } finally { r.close() }
    },
    ...background?.io,
  }
  main(argv, io).then(finish, (e) => { io.stderr(`${(e as Error).message}\n`); finish(1) })
}
