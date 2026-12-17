import { fileName, fileType } from '../../../protocol/files'
import { ABOUT_CHARS, MAX_FILE_BYTES, MAX_FILE_MB, MAX_FILES, MAX_WAIT_S } from '../../../protocol/limits'
import { isHarness, isLinkName, isOrigin, LINK_NAMES, type CopyBody, type FileInfo, type LinkName, type ReplyBody, type Running }
  from '../../../protocol/types'
import type { Env } from './context'
import { badRequest, tooLarge } from './respond'

export const ID_RE = /^[a-z0-9-]{1,63}$/

export const numberOr = (v: string | undefined, fallback: number) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : fallback)
export const isString = (v: unknown): v is string => typeof v === 'string'

export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await req.json()
    return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null
  } catch {
    return null
  }
}

// What a send carries: its text and files. JSON without files; multipart/form-data with them. A message needs text or
// a file.
export type Upload = { info: FileInfo; file: File }
export type Send = { text: string; files: Upload[] }
export async function readSend(req: Request): Promise<Send | Response> {
  if (!req.headers.get('Content-Type')?.startsWith('multipart/form-data')) {
    const b = await readJson(req)
    return b && isString(b.text) && b.text !== '' ? { text: b.text, files: [] } : badRequest('text is required')
  }
  if (Number(req.headers.get('Content-Length') ?? 0) > MAX_FILES * MAX_FILE_BYTES + 65536) return tooLarge('files too large')
  const form = await req.formData().catch(() => null)
  if (!form) return badRequest('invalid form')
  const text = form.get('text')
  const files = (form.getAll('file') as unknown as (File | string)[]).filter((f): f is File => typeof f !== 'string')
  if (text !== null && !isString(text)) return badRequest('invalid text')
  if (!text && !files.length) return badRequest('text is required')
  if (files.length > MAX_FILES) return tooLarge(`at most ${MAX_FILES} files`)
  if (files.some((f) => f.size > MAX_FILE_BYTES)) return tooLarge(`a file is over ${MAX_FILE_MB} MB`)
  return { text: text ?? '', files: files.map((file, n) => {
    const name = fileName(file.name, n)
    return { info: { name, type: fileType(name), size: file.size }, file }
  }) }
}

const isFiles = (v: unknown): v is FileInfo[] => Array.isArray(v) && v.length <= MAX_FILES && v.every((f) =>
  typeof f === 'object' && f !== null && isString(f.name) && f.name === fileName(f.name, 0) && f.type === fileType(f.name)
  && typeof f.size === 'number' && Number.isSafeInteger(f.size) && f.size >= 0 && f.size <= MAX_FILE_BYTES)

export function since(url: URL): number | undefined {
  const n = Number(url.searchParams.get('since') ?? NaN)
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined
}

export function waitMs(url: URL, env: Env): number {
  const max = numberOr(env.MAX_WAIT_S, MAX_WAIT_S)
  const s = Number(url.searchParams.get('wait'))
  return (Number.isFinite(s) ? Math.min(Math.max(s, 0), max) : 0) * 1000
}

export const SESSION_COOKIE = 'volo', SESSION_MS = 30 * 86400_000
export const cookieOf = (req: Request, name: string) => (req.headers.get('Cookie') ?? '').split(';').map((c) => c.trim())
  .find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1)
export const sessionOf = (req: Request) => cookieOf(req, SESSION_COOKIE)

export function bearerToken(header: string | null): string {
  return header?.startsWith('Bearer ') ? header.slice(7) : ''
}
export const bearerOrSession = (req: Request) => bearerToken(req.headers.get('Authorization')) || (sessionOf(req) ?? '')

const isLinks = (v: unknown): v is LinkName[] =>
  Array.isArray(v) && v.length > 0 && v.length <= LINK_NAMES.length && v.every(isLinkName) && new Set(v).size === v.length

const VERSION_RE = /^[0-9A-Za-z.+-]{1,32}$/
const isFolder = (v: unknown): v is string => isString(v) && v !== '' && v.length <= 1024
export function parseRunning(b: Record<string, unknown> | null): Running | Response {
  const { harness, cwd, links, version, rooms, live, sandbox, about } = b ?? {}
  if (!isHarness(harness)) return badRequest('invalid harness')
  if (cwd !== undefined && !isFolder(cwd)) return badRequest('invalid cwd')
  if (links !== undefined && !isLinks(links)) return badRequest('invalid links')
  if (version !== undefined && !(isString(version) && VERSION_RE.test(version))) return badRequest('invalid version')
  if (rooms !== undefined && typeof rooms !== 'boolean') return badRequest('invalid rooms')
  if (live !== undefined && typeof live !== 'boolean') return badRequest('invalid live')
  if (sandbox !== undefined && !(isString(sandbox) && sandbox !== '' && sandbox.length <= 80)) return badRequest('invalid sandbox')
  if (about !== undefined && !(isString(about) && about.trim() !== '' && about.length <= ABOUT_CHARS)) return badRequest('invalid about')
  return { harness, cwd, links, version, rooms, live, sandbox, about } as Running
}

export function parseReply(b: Record<string, unknown> | null): ReplyBody | null {
  if (!b || !isString(b.reply) || !isString(b.stderr)) return null
  if (b.exitCode !== null && typeof b.exitCode !== 'number') return null
  if (b.error !== undefined && !isString(b.error)) return null
  if (b.model !== undefined && !(isString(b.model) && /^[\x21-\x7e][\x20-\x7e]{0,99}$/.test(b.model))) return null
  if (b.workdir !== undefined && !isFolder(b.workdir)) return null
  return { exitCode: b.exitCode, reply: b.reply, stderr: b.stderr, error: b.error, model: b.model, workdir: b.workdir }
}

export function parseCopy(b: Record<string, unknown> | null): CopyBody | null {
  if (!b || !isString(b.sourceId) || !/^[A-Za-z0-9-]{1,64}$/.test(b.sourceId) || !isString(b.text)) return null
  if (b.files !== undefined && !isFiles(b.files)) return null
  if (b.text === '' && !(b.files as FileInfo[] | undefined)?.length) return null
  if (typeof b.createdAt !== 'number' || !Number.isSafeInteger(b.createdAt)) return null
  if (!isOrigin(b.origin)) return null
  const reply = b.reply === undefined ? undefined : parseReply(b.reply as Record<string, unknown>)
  if (reply === null || (b.origin === 'line' && (reply || b.files !== undefined))) return null
  return { sourceId: b.sourceId, text: b.text, createdAt: b.createdAt, origin: b.origin, reply, files: b.files as FileInfo[] | undefined }
}
