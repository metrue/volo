// The chat page's logic. The page inlines these functions with toString(), so each one stands alone: no imports
// but types, and nothing from outside its own body.
import type { Post, RoomState } from '../../../protocol/types'

// The steps under a finished answer: the log without a last line that only says what the reply says. A harness
// reports the agent's closing words as its last line, cut to one line of 500 characters.
export function steps(lines: string[], reply: string): string[] {
  const last = lines[lines.length - 1]
  if (!last || !reply) return lines
  return reply.replace(/\s+/g, ' ').trim().startsWith(last.replace(/…$/, '')) ? lines.slice(0, -1) : lines
}

// What a room is doing, for its captain: why it is paused, who works, whom it waits for, or how it went quiet.
export function roomStatus(s: RoomState, posts: Pick<Post, 'from'>[], name: (address: string) => string): string {
  const names = (agents: RoomState['agents']) => agents.map((a) => name(a.address) + (a.busy ? ' (busy with its own message)' : '')).join(', ')
  if (s.paused === 'captain') return 'Paused'
  if (s.paused === 'turns') return `Paused after ${s.limit} turns`
  if (s.paused === 'plan') return 'Paused: no messages left today'
  const working = s.agents.filter((a) => a.working), waiting = s.agents.filter((a) => a.waiting), offline = s.agents.filter((a) => a.offline)
  if (working.length) return `Working: ${names(working)}`
  if (waiting.length) return `Waiting for ${names(waiting)}`
  if (offline.length) return `Waiting for ${names(offline)} to come online`
  const passed = s.agents.length && posts.at(-1)?.from === 'captain' && !s.agents.some((a) => a.failed !== undefined)
  return passed ? 'Quiet: everyone passed' : 'Quiet'
}

export function cardState(status: { online: boolean }, messages: { status: string }[]): 'running' | 'idle' | 'offline' {
  if (messages.some((m) => m.status === 'running')) return 'running'
  return status.online ? 'idle' : 'offline'
}

// Kinds are the tags the page builds; text is a text node.
export type Span = { kind: 'text' | 'code' | 'b' | 'em' | 'a'; text: string; href?: string }
type Lines = { kind: 'p' | 'h4' | 'pre' | 'ul' | 'ol' | 'blockquote'; lines: Span[][] }
export type Block = Lines | { kind: 'table'; rows: Span[][][] }

// The Markdown agents answer in, as blocks of lines of spans; the page builds them with textContent, never as HTML.
export function markdown(source: string): Block[] {
  const spans = (line: string): Span[] => {
    const out: Span[] = []
    const re = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])|\*([^*\s](?:[^*]*[^*\s])?)\*/g
    let at = 0
    for (let m = re.exec(line); m; m = re.exec(line)) {
      if (m.index > at) out.push({ kind: 'text', text: line.slice(at, m.index) })
      if (m[1] !== undefined) out.push({ kind: 'code', text: m[1] })
      else if (m[2] !== undefined) out.push({ kind: 'b', text: m[2] })
      else if (m[3] !== undefined) out.push({ kind: 'a', text: m[3], href: m[4] })
      else if (m[5] !== undefined) out.push({ kind: 'a', text: m[5], href: m[5] })
      else out.push({ kind: 'em', text: m[6] })
      at = re.lastIndex
    }
    if (at < line.length) out.push({ kind: 'text', text: line.slice(at) })
    return out
  }
  // A table row's cells: split on pipes, but not on an escaped \|.
  const cells = (line: string) => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))
  const delimiter = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
  const blocks: Block[] = []
  const lines = source.split('\n')
  const add = (kind: Lines['kind'], line: Span[]) => {
    const last = blocks[blocks.length - 1]
    if (last && last.kind === kind && kind !== 'h4') last.lines.push(line)
    else blocks.push({ kind, lines: [line] })
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let m: RegExpExecArray | null
    if (/^\s*```/.test(line)) {
      const code: string[] = []
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i])
      blocks.push({ kind: 'pre', lines: [[{ kind: 'text', text: code.join('\n') }]] })
    } else if (line.includes('|') && delimiter.test(lines[i + 1] ?? '') && cells(lines[i + 1]).length === cells(line).length) {
      const head = cells(line), rows = [head]
      i++
      while (lines[i + 1]?.includes('|')) { const row = cells(lines[++i]); rows.push(head.map((_, k) => row[k] ?? '')) }
      blocks.push({ kind: 'table', rows: rows.map((row) => row.map(spans)) })
    } else if (!line.trim()) blocks.push({ kind: 'p', lines: [] })
    else if ((m = /^#{1,6}\s+(.*)$/.exec(line))) add('h4', spans(m[1]))
    else if ((m = /^\s*[-*+]\s+(.*)$/.exec(line))) add('ul', spans(m[1]))
    else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) add('ol', spans(m[1]))
    else if ((m = /^>\s?(.*)$/.exec(line))) add('blockquote', spans(m[1]))
    else add('p', spans(line))
  }
  return blocks.filter((b) => b.kind === 'table' || b.lines.length)
}
