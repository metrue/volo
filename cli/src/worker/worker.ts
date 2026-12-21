import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { oneLine } from '../adapters/progress.js'
import { keepsCopies, Rejected, Replaced, type Channel } from '../channels/channel.js'
import type { AgentState } from '../state/agents.js'
import { fit, MAX_TEXT_BYTES, PROGRESS_LINES_PER_FRAME, utf8Bytes } from '../protocol/limits.js'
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

// One worker, one session, served through each of its channels. A channel is asked for a message only while no turn
// runs and it holds no message waiting here: a server fails its running messages, copies included, whenever asked.
// The session is what open gives; once it ends, the worker answers the message in flight, lets its copies finish
// and stops.
export async function serve(o: {
  channels: Channel[]; state: AgentState; cwd: string; open: Open
  signal: AbortSignal; onReady?: (id: string) => void; log: (line: string) => void; sleep?: (ms: number) => Promise<void>
}): Promise<'stopped' | 'replaced'> {
  const { channels, state, log } = o
  // The channels that keep the agent's turns from elsewhere.
  const copied = channels.filter(keepsCopies)
  const sleep = o.sleep ?? defaultSleep
  const done = new AbortController()
  const signal = AbortSignal.any([o.signal, done.signal])
  const where = (channel: Channel) => (channels.length > 1 ? `${channel.name} ` : '')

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

  async function sendReply(channel: Channel, mid: string, body: ReplyBody, fallback = false): Promise<'sent' | 'replaced' | 'abort'> {
    const wait = backoff()
    while (!signal.aborted) {
      try {
        const r = await unlessAborted(channel.reply(mid, body))
        return r === 'abort' ? 'abort' : 'sent'
      } catch (e) {
        if (e instanceof Replaced) return 'replaced'
        if (e instanceof Rejected) {
          log(`reply to ${mid} rejected: ${e.message}`)
          if (fallback) return 'sent'
          return sendReply(channel, mid, { exitCode: body.exitCode, reply: '', stderr: body.stderr.slice(-MAX_FALLBACK_STDERR),
            error: e.message }, true)
        }
        log(`reply to ${mid} failed (${(e as Error).message}); retrying`)
        await wait.wait()
      }
    }
    return 'abort'
  }

  prune(o.cwd)
  const mirror = new Mirror(state.id, log, unlessAborted)

  async function handle(channel: Channel, next: Message): Promise<'done' | 'aborted' | 'replaced'> {
    const short = next.id.slice(0, 8), started = Date.now()
    const n = next.files?.length ?? 0
    log(`${clock()} ▶ ${short} ${where(channel)}${quoted(next.text)}${n ? ` + ${n} file${n > 1 ? 's' : ''}` : ''}`)
    // A room lives on one server, so its turns are not copied to the others.
    const others = next.room ? [] : copied.filter((l) => l !== channel)
    const copy: CopyBody = { sourceId: next.id, text: next.text, createdAt: next.createdAt,
      origin: channel.name === 'local' ? 'local' : 'remote', ...(next.files && { files: next.files }) }
    const copies = await unlessAborted(Promise.all(others.map((l) => l.copy(copy)
      .then((m) => [{ channel: l, mid: m.id }], () => []))))
    if (copies === 'abort') { log(`${clock()} ■ ${short} stopped`); return 'aborted' }
    const targets = [{ channel, mid: next.id }, ...copies.flat()]
      .map((t) => ({ connection: listening.get(t.channel)!.connection, mid: t.mid, where: where(t.channel) }))
    let body: ReplyBody | undefined
    try {
      const text = await receive(o.cwd, next, (i) => channel.file ? channel.file(next.id, i) : Promise.reject(new Error(`${channel.name} sends no files`)))
      body = await answer(next.id, text, targets)
    } catch (e) {
      body = { exitCode: null, reply: '', stderr: '', error: (e as Error).message }
    }
    if (!body && takeover.aborted) return 'replaced'
    if (!body || signal.aborted) { log(`${clock()} ■ ${short} stopped`); return 'aborted' }
    const took = elapsed(Date.now() - started)
    log(body.exitCode === 0 && !body.error ? `${clock()} ✓ ${short} done in ${took}`
      : `${clock()} ✗ ${short} failed after ${took}: ${body.error ?? `exit ${body.exitCode}`}`)
    if (await sendReply(channel, next.id, body) === 'replaced') return 'replaced'
    await Promise.all(others.map((l) => mirror.copy(l, { ...copy, reply: body })))
    return 'done'
  }

  const queue: Array<{ channel: Channel; message: Message }> = []
  // Each channel's connection, and when it was last asked for a message and answered.
  type Listening = { connection: ReturnType<Channel['listen']>; askedSince?: number; settledAt: number
    failing: boolean; retry: ReturnType<typeof backoff> }
  const listening = new Map<Channel, Listening>(channels.map((l) => {
    const retry = backoff()
    const connection = l.listen({
      onAnswer: () => { o.onReady?.(state.id); retry.reset(); if (keepsCopies(l)) void mirror.flush(l) },
      onVerdict: (id, allow) => runner.decide?.(id, allow),
    })
    return [l, { connection, settledAt: 0, failing: false, retry }]
  }))
  const takeover = AbortSignal.any([...listening.values()].map((p) => p.connection.replaced))
  let busy = false, replaced = false, freeSince = Date.now()
  let wake = () => {}
  let woken = new Promise<void>((r) => { wake = r })
  const notify = () => { const w = wake; woken = new Promise<void>((r) => { wake = r }); w() }
  const holds = (channel: Channel) => queue.some((q) => q.channel === channel)

  function typed(e: Extract<Event, { type: 'terminal' }>) {
    log(`${clock()} ⌨ ${e.id.slice(0, 8)} ${quoted(e.text)}`)
    const text = utf8Bytes(e.text) <= MAX_TEXT_BYTES ? e.text : fit(e.text, MAX_TEXT_BYTES - utf8Bytes(CUT)) + CUT
    const reply = { ...e.reply, ...workdir() }
    for (const l of copied) void mirror.copy(l, { sourceId: e.id, text, createdAt: e.createdAt, origin: 'terminal', reply })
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
      for (const l of copied) void mirror.copy(l, { sourceId: randomUUID(), text: e.text, createdAt: Date.now(), origin: 'line' })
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

  async function listen(channel: Channel): Promise<void> {
    const p = listening.get(channel)!
    while (!signal.aborted && !replaced) {
      if (busy || holds(channel)) { await unlessAborted(woken); continue }
      p.askedSince = Date.now()
      const next = await unlessAborted(p.connection.next()).catch((e: unknown) => e as Error)
      p.askedSince = undefined
      p.settledAt = Date.now()
      p.failing = next instanceof Error
      if (takeover.aborted) replaced = true
      notify()
      if (replaced || next === 'abort') return
      if (next instanceof Error) {
        log(`${where(channel)}connection failed (${next.message}); retrying`)
        if (channel.revive) await unlessAborted(channel.revive())
        await p.retry.wait()
        continue
      }
      queue.push({ channel, message: next })
      notify()
    }
  }

  // A server has had its say since the worker became free when it holds a message here, is failing, has answered since,
  // or was asked before: a server pushes a message to a worker that asked as soon as it has one.
  const heard = (channel: Channel) => {
    const p = listening.get(channel)!
    return holds(channel) || p.failing || p.settledAt >= freeSince || (p.askedSince !== undefined && p.askedSince < freeSince)
  }

  const listeners = channels.map(listen)
  while (!signal.aborted && !replaced && !ended) {
    const wait = queue.length ? freeSince + GATHER_MS - Date.now() : Infinity
    if (!queue.length || (wait > 0 && !channels.every(heard))) {
      await unlessAborted(Number.isFinite(wait) ? Promise.race([woken, new Promise((r) => setTimeout(r, wait))]) : woken)
      continue
    }
    queue.sort((a, b) => a.message.createdAt - b.message.createdAt)
    const { channel, message } = queue.shift()!
    busy = true
    const outcome = await handle(channel, message)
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

// A message the turn answers, on one channel: its progress is shown there.
type Target = { connection: Pick<ReturnType<Channel['listen']>, 'progress'>; mid: string; where: string }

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
