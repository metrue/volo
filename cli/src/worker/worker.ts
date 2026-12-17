import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { oneLine } from '../adapters/progress.js'
import { isPermanent, ServerError, type ServerClient } from '../servers/client.js'
import type { Connection, Hears } from '../servers/connection.js'
import type { AgentState } from '../state/agents.js'
import { MAX_TEXT_BYTES, PROGRESS_LINES_PER_FRAME, utf8Bytes } from '../protocol/limits.js'
import type { CopyBody, Message, ReplyBody } from '../protocol/types.js'
import { Mirror } from './mirror.js'
import { clock, type Event, type Open } from './turn.js'
import { move, prune, receive } from './uploads.js'

const BACKOFF_START_MS = 1000
const BACKOFF_MAX_MS = 30_000
// The timer is deliberately ref'd: while backing off it can be the only handle keeping the process alive.
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const MAX_FALLBACK_STDERR = 1000
// How long a free worker waits for servers it has not heard from since its last turn before running the oldest message.
const GATHER_MS = 1000
const PROGRESS_INTERVAL_MS = 1000
const CUT = '\n\n(cut: the rest is in the terminal)'

// One folder can be spelled several ways: a trailing slash, a link, another case on macOS.
const real = (dir: string) => { try { return realpathSync.native(dir) } catch { return resolve(dir) } }

const quoted = (text: string) => JSON.stringify(oneLine(text).slice(0, 60))

function elapsed(ms: number) {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${s % 60}s`
}

export type Link = {
  name: string; agentToken: string
  client: Pick<ServerClient, 'reply' | 'copy' | 'file'> & {
    connect(agentToken: string, id: string, on: Required<Hears>): Pick<Connection, 'next' | 'note' | 'asks' | 'progress' | 'replaced' | 'close'> }
  // Brings the server back when it stops answering (the local server, which this machine runs).
  revive?: () => Promise<void>
}

// One worker, one session, served through each of its servers. A server is asked for a message only while no turn runs
// and it holds no message waiting here: the server fails its running messages, copies included, whenever asked.
// The session is what open gives; once it ends, the worker answers the message in flight, lets its copies finish
// and stops.
export async function serve(o: {
  links: Link[]; state: AgentState; cwd: string; open: Open
  signal: AbortSignal; onReady?: (id: string) => void; log: (line: string) => void; sleep?: (ms: number) => Promise<void>
}): Promise<'stopped' | 'replaced'> {
  const { links, state, log } = o
  const sleep = o.sleep ?? defaultSleep
  const done = new AbortController()
  const signal = AbortSignal.any([o.signal, done.signal])
  const where = (link: Link) => (links.length > 1 ? `${link.name} ` : '')

  const aborted = new Promise<'abort'>((resolve) => {
    if (signal.aborted) resolve('abort')
    else signal.addEventListener('abort', () => resolve('abort'), { once: true })
  })
  const unlessAborted = <T>(p: Promise<T>) => Promise.race([p, aborted])

  const backoff = () => {
    let next = BACKOFF_START_MS
    return { reset() { next = BACKOFF_START_MS },
      wait() { const ms = next; next = Math.min(next * 2, BACKOFF_MAX_MS); return unlessAborted(sleep(ms)) } }
  }

  async function sendReply(link: Link, mid: string, body: ReplyBody, fallback = false): Promise<'sent' | 'replaced' | 'abort'> {
    const wait = backoff()
    while (!signal.aborted) {
      try {
        const r = await unlessAborted(link.client.reply(link.agentToken, state.id, mid, body))
        return r === 'abort' ? 'abort' : 'sent'
      } catch (e) {
        if (e instanceof ServerError && e.status === 401) return 'replaced'
        if (isPermanent(e)) {
          log(`reply to ${mid} rejected: ${(e as Error).message}`)
          if (fallback) return 'sent'
          return sendReply(link, mid, { exitCode: body.exitCode, reply: '', stderr: body.stderr.slice(-MAX_FALLBACK_STDERR),
            error: `reply rejected by server (${(e as ServerError).status})` }, true)
        }
        log(`reply to ${mid} failed (${(e as Error).message}); retrying`)
        await wait.wait()
      }
    }
    return 'abort'
  }

  prune(o.cwd)
  const mirror = new Mirror(state.id, log, unlessAborted)

  async function handle(link: Link, next: Message): Promise<'done' | 'aborted' | 'replaced'> {
    const short = next.id.slice(0, 8), started = Date.now()
    const n = next.files?.length ?? 0
    log(`${clock()} ▶ ${short} ${where(link)}${quoted(next.text)}${n ? ` + ${n} file${n > 1 ? 's' : ''}` : ''}`)
    // A room lives on one server, so its turns are not copied to the others.
    const others = next.room ? [] : links.filter((l) => l !== link)
    const copy: CopyBody = { sourceId: next.id, text: next.text, createdAt: next.createdAt,
      origin: link.name === 'local' ? 'local' : 'remote', ...(next.files && { files: next.files }) }
    const copies = await unlessAborted(Promise.all(others.map((l) => l.client.copy(l.agentToken, state.id, copy)
      .then((m) => [{ link: l, mid: m.id }], () => []))))
    if (copies === 'abort') { log(`${clock()} ■ ${short} stopped`); return 'aborted' }
    const targets = [{ link, mid: next.id }, ...copies.flat()]
      .map((t) => ({ connection: listening.get(t.link)!.connection, mid: t.mid, where: where(t.link) }))
    let body: ReplyBody | undefined
    try {
      const text = await receive(o.cwd, next, (i) => link.client.file(link.agentToken, state.id, next.id, i))
      body = await answer(next.id, text, targets)
    } catch (e) {
      body = { exitCode: null, reply: '', stderr: '', error: (e as Error).message }
    }
    if (!body && takeover.aborted) return 'replaced'
    if (!body || signal.aborted) { log(`${clock()} ■ ${short} stopped`); return 'aborted' }
    const took = elapsed(Date.now() - started)
    log(body.exitCode === 0 && !body.error ? `${clock()} ✓ ${short} done in ${took}`
      : `${clock()} ✗ ${short} failed after ${took}: ${body.error ?? `exit ${body.exitCode}`}`)
    if (await sendReply(link, next.id, body) === 'replaced') return 'replaced'
    await Promise.all(others.map((l) => mirror.copy(l, { ...copy, reply: body })))
    return 'done'
  }

  const queue: Array<{ link: Link; message: Message }> = []
  // Each link's connection, and when it was last asked for a message and answered.
  type Listening = { connection: ReturnType<Link['client']['connect']>; askedSince?: number; settledAt: number
    failing: boolean; retry: ReturnType<typeof backoff> }
  const listening = new Map<Link, Listening>(links.map((l) => {
    const retry = backoff()
    const connection = l.client.connect(l.agentToken, state.id, {
      onAnswer: () => { o.onReady?.(state.id); retry.reset(); void mirror.flush(l) },
      onVerdict: (id, allow) => runner.decide?.(id, allow),
    })
    return [l, { connection, settledAt: 0, failing: false, retry }]
  }))
  const takeover = AbortSignal.any([...listening.values()].map((p) => p.connection.replaced))
  let busy = false, replaced = false, freeSince = Date.now()
  let wake = () => {}
  let woken = new Promise<void>((r) => { wake = r })
  const notify = () => { const w = wake; woken = new Promise<void>((r) => { wake = r }); w() }
  const holds = (link: Link) => queue.some((q) => q.link === link)

  function typed(e: Extract<Event, { type: 'terminal' }>) {
    log(`${clock()} ⌨ ${e.id.slice(0, 8)} ${quoted(e.text)}`)
    const text = utf8Bytes(e.text) <= MAX_TEXT_BYTES ? e.text : fit(e.text, MAX_TEXT_BYTES - utf8Bytes(CUT)) + CUT
    const reply = { ...e.reply, ...workdir() }
    for (const l of links) void mirror.copy(l, { sourceId: e.id, text, createdAt: e.createdAt, origin: 'terminal', reply })
  }

  // The message in flight: where its steps are shown. A harness starts in cwd and may say it works elsewhere, in a
  // worktree say; the folder it said last is where a message's files go, and the replies name it.
  let turn: { mid: string; senders: Array<ReturnType<typeof progressSender>> } | undefined
  let folder = o.cwd
  const home = real(o.cwd)
  const workdir = () => folder === o.cwd ? {} : { workdir: folder }
  const carry = (from: string, to: string) => {
    if (!turn || real(from) === real(to)) return
    try { move(from, to, turn.mid); prune(to) } catch (err) {
      log(`files of ${turn.mid.slice(0, 8)} not moved to ${to}: ${(err as Error).message}`)
    }
  }
  let ended = false
  const runner = o.open((e) => {
    if (e.type === 'ended') { log(`${clock()} the session ended: ${e.reason}`); ended = true; notify(); return }
    if (e.type === 'folder') {
      const to = real(e.path) === home ? o.cwd : e.path
      carry(folder, to)
      folder = to
      return
    }
    if (e.type === 'terminal') { typed(e); return }
    if (e.type === 'line') {
      log(`${clock()} — ${e.text}`)
      for (const l of links) void mirror.copy(l, { sourceId: randomUUID(), text: e.text, createdAt: Date.now(), origin: 'line' })
      return
    }
    if (e.type === 'note') {
      log(`${clock()} ${e.text === null ? 'takes messages again' : `takes no message: ${e.text}`}`)
      for (const p of listening.values()) p.connection.note(e.text)
      return
    }
    if (e.type === 'asks') {
      for (const p of listening.values()) p.connection.asks(e.asks)
      return
    }
    const shown = e.line.replaceAll(`${folder}/`, '')
    log(`${clock()}   ${shown}`)
    for (const s of turn?.senders ?? []) s.push(shown)
  })

  // The reply to one message, or none when the turn was stopped; its steps are all shown before it.
  async function answer(mid: string, text: string, targets: Target[]): Promise<ReplyBody | undefined> {
    turn = { mid, senders: targets.map((t) => progressSender(t, signal, log)) }
    carry(o.cwd, folder)
    try {
      const reply = await runner.send({ id: mid, text })
      await Promise.all(turn.senders.map((s) => s.close()))
      return reply && { ...reply, ...workdir() }
    } finally { turn = undefined }
  }

  AbortSignal.any([signal, takeover]).addEventListener('abort', () => runner.close(), { once: true })

  async function listen(link: Link): Promise<void> {
    const p = listening.get(link)!
    while (!signal.aborted && !replaced) {
      if (busy || holds(link)) { await unlessAborted(woken); continue }
      p.askedSince = Date.now()
      const next = await unlessAborted(p.connection.next()).catch((e: unknown) => e as Error)
      p.askedSince = undefined
      p.settledAt = Date.now()
      p.failing = next instanceof Error
      if (takeover.aborted) replaced = true
      notify()
      if (replaced || next === 'abort') return
      if (next instanceof Error) {
        log(`${where(link)}server connection failed (${next.message}); retrying`)
        if (link.revive) await unlessAborted(link.revive())
        await p.retry.wait()
        continue
      }
      queue.push({ link, message: next })
      notify()
    }
  }

  // A server has had its say since the worker became free when it holds a message here, is failing, has answered since,
  // or was asked before: a server pushes a message to a worker that asked as soon as it has one.
  const heard = (link: Link) => {
    const p = listening.get(link)!
    return holds(link) || p.failing || p.settledAt >= freeSince || (p.askedSince !== undefined && p.askedSince < freeSince)
  }

  const listeners = links.map(listen)
  while (!signal.aborted && !replaced && !ended) {
    const wait = queue.length ? freeSince + GATHER_MS - Date.now() : Infinity
    if (!queue.length || (wait > 0 && !links.every(heard))) {
      await unlessAborted(Number.isFinite(wait) ? Promise.race([woken, new Promise((r) => setTimeout(r, wait))]) : woken)
      continue
    }
    queue.sort((a, b) => a.message.createdAt - b.message.createdAt)
    const { link, message } = queue.shift()!
    busy = true
    const outcome = await handle(link, message)
    busy = false
    freeSince = Date.now()
    notify()
    if (outcome === 'replaced') replaced = true
    if (outcome !== 'done') break
  }
  await mirror.idle()
  done.abort()
  notify()
  runner.close()
  for (const p of listening.values()) p.connection.close()
  await Promise.all(listeners)
  return replaced ? 'replaced' : 'stopped'
}

// A message the turn answers, on one server: its progress is shown there.
type Target = { connection: Pick<Connection, 'progress'>; mid: string; where: string }

// The page shows progress on a best-effort basis: a connection that is down costs that turn's log, never the
// turn, and at most one frame per second goes to the server.
function progressSender(target: Target, signal: AbortSignal, log: (line: string) => void) {
  const pending: string[] = []
  let off = false, lastPostEnded = 0, draining: Promise<void> | undefined
  async function drain() {
    while (pending.length && !off && !signal.aborted) {
      await defaultSleep(Math.max(0, lastPostEnded + PROGRESS_INTERVAL_MS - Date.now()))
      try { await target.connection.progress(target.mid, pending.splice(0, PROGRESS_LINES_PER_FRAME)) }
      catch (e) { off = true; log(`progress not shown on the ${target.where}page: ${(e as Error).message}`) }
      lastPostEnded = Date.now()
    }
  }
  return {
    push(line: string) { pending.push(line); draining ??= drain().finally(() => { draining = undefined }) },
    close: async () => { await draining },
  }
}

// The longest start of text that is at most bytes long in UTF-8, never splitting a character.
function fit(text: string, bytes: number): string {
  return new TextDecoder().decode(new TextEncoder().encode(text).subarray(0, bytes), { stream: true })
}
