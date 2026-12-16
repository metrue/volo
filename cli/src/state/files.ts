import { chmodSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const home = () => process.env.VOLO_HOME ?? join(homedir(), '.volo')

export function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true })
  chmodSync(dir, 0o700)
}

export function readJson<T>(path: string): T | undefined {
  try { return JSON.parse(readFileSync(path, 'utf8')) as T } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    if (e instanceof SyntaxError) throw new Error(`${path} is not valid JSON`)
    throw e
  }
}

export const alive = (pid: number) => {
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

// A lock this process holds until it releases it or ends: one a process that is gone held is taken over. The pid is
// written before the lock appears, so no one reads it empty.
export function takeLock(path: string): (() => void) | undefined {
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, String(process.pid), { mode: 0o600 })
  try {
    for (;;) {
      try { linkSync(tmp, path); return () => rmSync(path, { force: true }) } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      }
      let holder: number
      try { holder = Number(readFileSync(path, 'utf8')) } catch { continue }
      if (alive(holder)) return undefined
      rmSync(path, { force: true })
    }
  } finally { rmSync(tmp, { force: true }) }
}

export const writeJsonAtomic = (path: string, value: unknown) => writeFileAtomic(path, JSON.stringify(value, null, 2))

export function writeFileAtomic(path: string, text: string): void {
  const tmp = `${path}.${process.pid}.tmp`
  try {
    writeFileSync(tmp, text, { mode: 0o600 })
    renameSync(tmp, path)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}
