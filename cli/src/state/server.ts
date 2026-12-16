import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ensureDir, home, writeFileAtomic } from './files.js'

export const serverDir = () => join(home(), 'relay')
const serverPortFile = () => join(serverDir(), 'port')
const savedServerPort = () => { try { return readFileSync(serverPortFile(), 'utf8').trim() } catch { return '' } }
export const saveServerPort = (port: number) => { ensureDir(serverDir()); writeFileSync(serverPortFile(), String(port), { mode: 0o600 }) }
export const SERVER_PORT = 8787
// VOLO_RELAY_PORT is its old name.
export const chosenPort = (env: NodeJS.ProcessEnv) => env.VOLO_SERVER_PORT || env.VOLO_RELAY_PORT
export const localServerPort = (env: NodeJS.ProcessEnv = process.env) => Number(chosenPort(env) || savedServerPort() || SERVER_PORT)
export const localServerUrl = (env: NodeJS.ProcessEnv = process.env) => `http://localhost:${localServerPort(env)}`

export const newOwnerToken = () => randomBytes(32).toString('base64url')

// Kept on disk in the server's folder, so a server keeps one owner token across restarts.
export function ownerTokenIn(dir: string): string {
  const file = join(dir, 'owner.env')
  try {
    const token = /^OWNER_TOKEN=(\S+)$/m.exec(readFileSync(file, 'utf8'))?.[1]
    if (token) return token
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
  ensureDir(dir)
  const token = newOwnerToken()
  writeFileAtomic(file, `OWNER_TOKEN=${token}\n`)
  return token
}

// Not relay/.env: "volo relay" from before both addresses deletes that file when it stops.
export const localOwnerToken = () => { ensureDir(home()); return ownerTokenIn(serverDir()) }
