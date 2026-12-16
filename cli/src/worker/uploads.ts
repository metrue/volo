import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileName } from '../protocol/files.js'
import { RETENTION_MS } from '../protocol/limits.js'
import type { Message } from '../protocol/types.js'

// Inside the agent's folder, so every harness can read them; the folder ignores itself, so git does not see them.
const FOLDER = '.volo/uploads'
// A message id names a folder here, and the server that sent it is not trusted with the disk.
const ID = /^[\w-]{1,64}$/

// Saves the files message m was sent with into the agent's folder and returns what the harness is asked: m's text
// with where each file is, or that it could not be fetched.
export async function receive(cwd: string, m: Message, fetch: (n: number) => Promise<Uint8Array>): Promise<string> {
  if (!m.files?.length || !ID.test(m.id)) return m.text
  const dir = `${FOLDER}/${m.id}`, taken = new Set<string>()
  mkdirSync(join(cwd, dir), { recursive: true })
  ignored(cwd)
  const lines = await Promise.all(m.files.map(async (f, n) => {
    const name = unique(fileName(f.name, n), taken)
    try {
      await writeFile(join(cwd, dir, name), await fetch(n))
      return `- ${dir}/${name} (${f.type}, ${f.size} bytes)`
    } catch (e) {
      return `- ${name}: could not be fetched (${(e as Error).message})`
    }
  }))
  return `${m.text}\n\nAttached files (in this folder):\n${lines.join('\n')}`.trimStart()
}

const ignored = (cwd: string) => {
  try { writeFileSync(join(cwd, '.volo', '.gitignore'), '*\n', { flag: 'wx' }) } catch { /* there already */ }
}

// Moves the files message mid came with to the folder the harness works in, where the message's paths lead.
export function move(from: string, to: string, mid: string): void {
  const source = join(from, FOLDER, mid)
  if (!ID.test(mid) || !existsSync(source) || !existsSync(to)) return
  mkdirSync(join(to, FOLDER), { recursive: true })
  ignored(to)
  cpSync(source, join(to, FOLDER, mid), { recursive: true })
  rmSync(source, { recursive: true, force: true })
}

// Two names a case-insensitive folder (macOS, Windows) would take for one get told apart.
function unique(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : ''
  let candidate = name
  for (let i = 2; taken.has(candidate.toLowerCase()); i++) candidate = `${stem}-${i}${ext}`
  taken.add(candidate.toLowerCase())
  return candidate
}

// Files go after the server's retention: by then the message they came with is gone too.
export function prune(cwd: string, now = Date.now()): void {
  const root = join(cwd, FOLDER)
  let dirs: string[]
  try { dirs = readdirSync(root) } catch { return }
  for (const dir of dirs) {
    if (now - statSync(join(root, dir)).mtimeMs > RETENTION_MS) rmSync(join(root, dir), { recursive: true, force: true })
  }
}
