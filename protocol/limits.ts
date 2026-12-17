export const MAX_TEXT_BYTES = 32768, MAX_QUEUED = 50, SENDS_PER_MINUTE = 30,
  RETENTION_MS = 7 * 86400_000, MAX_WAIT_S = 60, ONLINE_MS = 60_000
export const utf8Bytes = (s: string) => new TextEncoder().encode(s).length
// The longest start of text that is at most bytes long in UTF-8, never splitting a character.
export const fit = (text: string, bytes: number) => new TextDecoder().decode(new TextEncoder().encode(text).subarray(0, Math.max(0, bytes)), { stream: true })
export const FEED_MESSAGES = 20
export const MAX_FILES = 5, MAX_FILE_MB = 10, MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024
export const PROGRESS_LINE_CHARS = 500, PROGRESS_BYTES = 16384, PROGRESS_LINES_PER_FRAME = 50, PROGRESS_FRAME_BYTES = 32768
export const isProgress = (lines: unknown): lines is string[] => Array.isArray(lines) && lines.length > 0 &&
  lines.length <= PROGRESS_LINES_PER_FRAME && lines.every((l) => typeof l === 'string') && utf8Bytes(lines.join('\n')) <= PROGRESS_FRAME_BYTES
export const MAX_ASKS = 10, ASK_TOOL_CHARS = 100, ABOUT_CHARS = 300
export const MAX_ROOMS = 20, ROOM_AGENTS = 10, ROOM_TURNS = 100, ROOM_POST_CHARS = 4096, ROOM_TURN_BYTES = 65536
