const MAX_CHARS = 300
// Only these arguments are shown, so file contents a tool writes or edits never reach the progress log.
const MAIN_ARGS = ['file_path', 'path', 'pattern', 'globPattern', 'command', 'url', 'query', 'description']

export function oneLine(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > MAX_CHARS ? `${t.slice(0, MAX_CHARS - 1)}…` : t
}

export function toolArg(input: unknown): string | undefined {
  const args = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  return MAIN_ARGS.map((k) => args[k]).find((v): v is string => typeof v === 'string' && v !== '')
}

export function toolLine(name: unknown, input: unknown): string {
  const arg = toolArg(input)
  return oneLine(`→ ${typeof name === 'string' ? name : 'tool'}${arg ? ` ${arg}` : ''}`)
}

export function parseEvent(line: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(line)
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
  } catch { return null }
}

export const textOf = (content: unknown): string => typeof content === 'string' ? content.trim() : Array.isArray(content)
  ? content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text as string).join('\n').trim()
  : ''
