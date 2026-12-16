import { FEED_MESSAGES } from '../../../protocol/limits'
import type { CopyBody, FileInfo, Message, Origin, ReplyBody } from '../../../protocol/types'

export type Feed = { rev: number; messages: Message[] }
// A turn that just ended, and how long it waited for the worker to take it (0 for a copy, or one taken before this was kept).
export type Settled = { message: Message; waitMs: number }

const MAX_STDERR = 4096, MAX_REPLY = 262144
// A Durable Object's SQLite holds at most 2 MB in one value, so a file's bytes are kept in parts.
const PART_BYTES = 1024 * 1024

type Row = { id: string; text: string; status: Message['status']; created_at: number; finished_at: number | null
  reply: string | null; exit_code: number | null; error: string | null; stderr: string | null
  seq: number; progress: string | null; progress_count: number; rev: number; origin: Origin | null
  source_id: string | null; started_at: number | null; files: string | null
  room: string | null }

function toMessage(r: Row): Message {
  const m: Message = { id: r.id, text: r.text, status: r.status, createdAt: r.created_at }
  if (r.finished_at !== null) m.finishedAt = r.finished_at
  if (r.reply !== null) m.reply = r.reply
  if (r.exit_code !== null) m.exitCode = r.exit_code
  if (r.error !== null) m.error = r.error
  if (r.stderr !== null) m.stderr = r.stderr
  if (r.progress !== null) { m.progress = r.progress.split('\n'); m.progressCount = r.progress_count }
  if (r.origin !== null) m.origin = r.origin
  if (r.files !== null) m.files = JSON.parse(r.files) as FileInfo[]
  if (r.room !== null) m.room = r.room
  return m
}

const settled = (r: Row): Settled => ({ message: toMessage(r), waitMs: r.started_at === null ? 0 : r.started_at - r.created_at })

// An agent's SQLite database: its meta values and its messages. Every message write stamps the rows with the agent's
// next revision and calls onWrite, so whoever waits on the feed learns of it.
export class Store {
  constructor(private sql: SqlStorage, private onWrite: () => void) {
    this.createSchema()
  }

  createSchema() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, text TEXT NOT NULL, status TEXT NOT NULL,
      created_at INTEGER NOT NULL, finished_at INTEGER, reply TEXT, exit_code INTEGER, error TEXT, stderr TEXT,
      progress TEXT, progress_count INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL DEFAULT 0)`)
    // Agents created before progress or the feed existed have the table without these columns.
    const columns = new Set(this.sql.exec<{ name: string }>('PRAGMA table_info(messages)').toArray().map((c) => c.name))
    for (const column of ['progress TEXT', 'progress_count INTEGER NOT NULL DEFAULT 0', 'rev INTEGER NOT NULL DEFAULT 0',
      'origin TEXT', 'source_id TEXT', 'started_at INTEGER', 'files TEXT', 'room TEXT']) {
      if (!columns.has(column.split(' ')[0])) this.sql.exec(`ALTER TABLE messages ADD COLUMN ${column}`)
    }
    this.sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS messages_source ON messages(source_id)')
    this.sql.exec(`CREATE TABLE IF NOT EXISTS files (message_id TEXT NOT NULL, n INTEGER NOT NULL, part INTEGER NOT NULL,
      data BLOB NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (message_id, n, part))`)
  }

  meta(key: string): string | undefined {
    return this.sql.exec<{ value: string }>('SELECT value FROM meta WHERE key = ?', key).toArray()[0]?.value
  }

  setMeta(key: string, value: string | number) {
    this.sql.exec('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', key, String(value))
  }

  deleteMeta(key: string) {
    this.sql.exec('DELETE FROM meta WHERE key = ?', key)
  }

  clear() {
    this.sql.exec('DELETE FROM messages')
    this.sql.exec('DELETE FROM files')
    this.sql.exec('DELETE FROM meta')
  }

  private writeRows(sql: string, ...bindings: unknown[]): Row[] {
    const rev = Number(this.meta('rev') ?? 0) + 1
    const rows = this.sql.exec<Row>(sql, rev, ...bindings).toArray()
    if (!rows.length) return []
    this.setMeta('rev', rev)
    this.onWrite()
    return rows
  }

  private write(sql: string, ...bindings: unknown[]): Message[] {
    return this.writeRows(sql, ...bindings).map(toMessage)
  }

  // since null is a first load: the latest messages, including those written before revisions existed (rev 0).
  feedAfter(since: number | null): Feed {
    const rows = this.sql.exec<Row>('SELECT * FROM messages WHERE rev > ? ORDER BY seq DESC LIMIT ?',
      since ?? -1, FEED_MESSAGES).toArray()
    return { rev: Number(this.meta('rev') ?? 0), messages: rows.reverse().map(toMessage) }
  }

  find(mid: string): Message | null {
    const r = this.sql.exec<Row>('SELECT * FROM messages WHERE id = ?', mid).toArray()[0]
    return r ? toMessage(r) : null
  }

  findCopy(sourceId: string): Message | null {
    const r = this.sql.exec<Row>('SELECT * FROM messages WHERE source_id = ?', sourceId).toArray()[0]
    return r ? toMessage(r) : null
  }

  queuedCount(): number {
    return this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM messages WHERE status = 'queued'`).one().n
  }

  addQueued(id: string, text: string, createdAt: number, files?: FileInfo[]) {
    this.write(`INSERT INTO messages (rev, id, text, status, created_at, files) VALUES (?, ?, ?, 'queued', ?, ?) RETURNING *`,
      id, text, createdAt, files ? JSON.stringify(files) : null)
  }

  // A room turn waits without text: the room joins it when the worker takes the turn.
  addRoomTurn(id: string, room: string, createdAt: number) {
    this.write(`INSERT INTO messages (rev, id, text, status, created_at, room) VALUES (?, ?, '', 'queued', ?, ?) RETURNING *`, id, createdAt, room)
  }

  awaitsRoomTurn(room: string): boolean {
    return this.sql.exec(`SELECT 1 FROM messages WHERE status = 'queued' AND room = ? LIMIT 1`, room).toArray().length > 0
  }

  setText(mid: string, text: string): Message {
    return this.write('UPDATE messages SET rev = ?, text = ? WHERE id = ? RETURNING *', text, mid)[0]
  }

  drop(mid: string) {
    this.sql.exec('DELETE FROM messages WHERE id = ?', mid)
  }

  dropRoomTurns(room: string) {
    this.sql.exec(`DELETE FROM messages WHERE status = 'queued' AND room = ?`, room)
  }

  putFile(mid: string, n: number, bytes: ArrayBuffer) {
    const now = Date.now()
    for (let part = 0; part * PART_BYTES < bytes.byteLength || part === 0; part++) {
      this.sql.exec('INSERT OR REPLACE INTO files (message_id, n, part, data, created_at) VALUES (?, ?, ?, ?, ?)',
        mid, n, part, bytes.slice(part * PART_BYTES, (part + 1) * PART_BYTES), now)
    }
  }

  // File n as its message lists it, with its bytes: a copy lists files whose bytes are on the other server.
  file(mid: string, n: number): { info: FileInfo; bytes: Uint8Array } | null {
    const listed = this.sql.exec<{ files: string | null }>('SELECT files FROM messages WHERE id = ?', mid).toArray()[0]?.files
    const info = listed ? (JSON.parse(listed) as FileInfo[])[n] : undefined
    if (!info) return null
    const bytes = new Uint8Array(info.size)
    let at = 0, parts = 0
    for (const { data } of this.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM files WHERE message_id = ? AND n = ? ORDER BY part', mid, n)) {
      bytes.set(new Uint8Array(data), at)
      at += data.byteLength; parts++
    }
    return parts ? { info, bytes } : null
  }

  dropFiles(mid: string) {
    this.sql.exec('DELETE FROM files WHERE message_id = ?', mid)
  }

  // A copied turn is running from the start: the worker took it through the agent's other server. A line is done at once.
  addCopy(id: string, b: CopyBody) {
    const line = b.origin === 'line'
    this.write(`INSERT INTO messages (rev, id, text, status, created_at, finished_at, origin, source_id, files)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`, id, b.text, line ? 'done' : 'running', b.createdAt, line ? b.createdAt : null,
    b.origin, b.sourceId, b.files ? JSON.stringify(b.files) : null)
  }

  claimOldestQueued(): Message | null {
    return this.write(`UPDATE messages SET rev = ?, status = 'running', started_at = ?
      WHERE seq = (SELECT MIN(seq) FROM messages WHERE status = 'queued') RETURNING *`, Date.now())[0] ?? null
  }

  failRunning(error: string): Settled[] {
    return this.writeRows(`UPDATE messages SET rev = ?, status = 'failed', error = ?, finished_at = ?
      WHERE status = 'running' RETURNING *`, error, Date.now()).map(settled)
  }

  setProgress(mid: string, kept: string[], added: number): Message {
    return this.write('UPDATE messages SET rev = ?, progress = ?, progress_count = progress_count + ? WHERE id = ? RETURNING *',
      kept.join('\n'), added, mid)[0]
  }

  finish(mid: string, body: ReplyBody): Settled {
    const ok = body.exitCode === 0 && !body.error
    return settled(this.writeRows(
      `UPDATE messages SET rev = ?, status = ?, finished_at = ?, reply = ?, exit_code = ?, error = ?, stderr = ?
       WHERE id = ? RETURNING *`,
      ok ? 'done' : 'failed', Date.now(), body.reply.slice(0, MAX_REPLY), body.exitCode,
      ok ? null : (body.error ?? `exit ${body.exitCode}`), body.stderr.slice(-MAX_STDERR), mid,
    )[0])
  }

  // Files go with their message; those of a send that never queued (the Worker stopped in between) after an hour.
  deleteCreatedBefore(time: number) {
    this.sql.exec('DELETE FROM messages WHERE created_at < ?', time)
    this.sql.exec('DELETE FROM files WHERE created_at < ? AND message_id NOT IN (SELECT id FROM messages)', Date.now() - 3600_000)
  }
}
