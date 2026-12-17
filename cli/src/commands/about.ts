import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ABOUT_CHARS } from '../protocol/limits.js'
import type { AgentState } from '../state/agents.js'
import { UsageError } from './command.js'

export type About = { about?: string; owned?: string; from?: string }

// What the agent is for: the owner's words, given now or kept from an earlier up ('' forgets them), else the folder's
// README speaks for it. owned is what is saved; from names the file the rest came from.
export function resolveAbout(given: string | undefined, saved: AgentState | undefined, cwd: string): About {
  const words = given?.replace(/\s+/g, ' ').trim()
  if (words !== undefined && words.length > ABOUT_CHARS) throw new UsageError(`--about takes at most ${ABOUT_CHARS} characters`)
  const owned = words === undefined ? saved?.about : words || undefined
  return owned ? { about: owned, owned } : aboutFolder(cwd) ?? {}
}

function aboutFolder(cwd: string): About | undefined {
  for (const from of ['README.md', 'AGENTS.md']) {
    let about: string | undefined
    try { about = firstParagraph(readFileSync(join(cwd, from), 'utf8')) } catch { continue }
    if (about) return { about, from }
  }
  return undefined
}

function firstParagraph(markdown: string): string | undefined {
  let fenced = false
  const paragraph: string[] = []
  for (const raw of markdown.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('```')) { fenced = !fenced; continue }
    if (fenced) continue
    if (!line || /^(#|<|!\[|\[!\[|\||>|---|===)/.test(line)) {
      if (paragraph.length) break
      continue
    }
    paragraph.push(line)
  }
  const prose = paragraph.join(' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`|\*\*|__/g, '')
    .replace(/\s+/g, ' ').trim()
  return prose ? clip(prose) : undefined
}

const clip = (s: string) => s.length <= ABOUT_CHARS ? s : `${s.slice(0, ABOUT_CHARS - 1).replace(/\s+\S*$/, '')}…`
