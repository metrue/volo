import { openAsBlob, statSync } from 'node:fs'
import { basename } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAX_FILE_BYTES, MAX_FILE_MB, MAX_FILES } from '../protocol/limits.js'
import { notFound, ServerError, type Upload } from '../servers/client.js'
import type { Message, Post } from '../protocol/types.js'
import { readAgent } from '../state/agents.js'
import { NAME_RE } from '../protocol/identity.js'
import { agentId, parseOptions, printJson, Refusal, servers, UsageError, type Io, type OwnedServer } from './command.js'
import { roomAt, status } from './room.js'
import { iso } from '../protocol/time.js'

export async function send(argv: string[], io: Io): Promise<number> {
  const parsed = parseOptions(argv, { 'no-wait': { type: 'boolean' }, file: { type: 'string', multiple: true }, json: { type: 'boolean' } }, true)
  const [address, ...words] = parsed.positionals
  const paths = parsed.values.file ?? [], json = parsed.values.json === true, noWait = parsed.values['no-wait'] === true
  if (address && NAME_RE.test(address)) return sendRoom(io, address, words.join(' '), paths.length > 0, noWait, json)
  const id = agentId(address)
  if (!words.length && !paths.length) throw new UsageError('send needs the message text or a file')
  if (paths.length > MAX_FILES) throw new Refusal(`A message takes at most ${MAX_FILES} files.`)
  const files = await Promise.all(paths.map(upload))
  const saved = readAgent(id)
  const [via, first] = await servers(io).then((found) => sendThrough(found, id, words.join(' '), files, noWait ? 0 : 60)).catch((e: unknown) => {
    if (saved?.links.local && (e instanceof Refusal || notFound(e))) {
      throw new Refusal(`${saved.address} is stopped. Start it with "volo up" in ${saved.cwd ?? 'its folder'}.`)
    }
    throw e
  })
  let message = first
  if (noWait && !json) { io.stdout(`${message.id}\n`); return 0 }
  while (!noWait && message.status !== 'done' && message.status !== 'failed') {
    message = await via.client.getMessage(via.owner, id, message.id, 60)
  }
  const failed = message.status === 'failed'
  if (json) printJson(io, { id: message.id, status: message.status, reply: message.reply, error: failed ? message.error ?? 'failed' : undefined })
  else if (failed) io.stderr(`${message.error ?? 'failed'}\n`)
  else io.stdout(`${message.reply ?? ''}\n`)
  return failed ? 1 : 0
}

const POLL_MS = 1000

// A name without a machine is a room: the text is posted as the captain's, and each agent's post is printed as it
// arrives, until every agent has answered or passed, or the room pauses; then it says who is offline or failed, or
// that everyone passed.
async function sendRoom(io: Io, name: string, text: string, files: boolean, noWait: boolean, json: boolean): Promise<number> {
  if (files) throw new Refusal('A room takes text only for now; send the file to an agent, by its address.')
  if (!text.trim()) throw new UsageError('send needs the message text')
  const { server } = await roomAt(io, name)
  const sent = (await server.client.post(server.owner, name, text)).seq
  if (noWait) { if (json) printJson(io, { room: name, seq: sent }); return 0 }
  const wait = io.sleep ?? sleep
  const heard: Post[] = []
  let since = sent
  for (;;) {
    const { posts, state } = await server.client.posts(server.owner, name, since)
    heard.push(...posts)
    if (!json) for (const p of posts) io.stdout(`${p.from}:\n${p.text}\n\n`)
    since = posts.at(-1)?.seq ?? since
    if (!state.paused && !state.quiet) { await wait(POLL_MS); continue }
    const offline = state.paused ? [] : state.agents.filter((a) => a.offline)
    const failed = state.paused ? [] : state.agents.filter((a) => a.failed !== undefined)
    if (json) {
      printJson(io, { room: name, status: status(state), posts: heard.map((p) => ({ from: p.from, text: p.text, at: iso(p.at) })),
        offline: offline.map((a) => a.address), failed: failed.map((a) => ({ address: a.address, error: a.failed })) })
    } else if (state.paused) {
      io.stderr(`${name} is ${status(state)}${state.paused === 'plan' ? '.' : `; "volo room resume ${name}" lets it go on.`}\n`)
    } else {
      for (const a of state.agents) {
        if (a.offline) io.stderr(`${a.address} is offline; it takes its turn when it is back.\n`)
        if (a.failed !== undefined) io.stderr(`${a.address} failed its turn and posted nothing: ${a.failed}\n`)
      }
      if (!heard.length && state.agents.length && !offline.length && !failed.length) io.stderr('Everyone passed.\n')
    }
    return 0
  }
}

// The first server that knows the worker takes the message: the local one when it is running.
async function sendThrough([r, ...rest]: OwnedServer[], id: string, text: string, files: Upload[], waitS: number): Promise<[OwnedServer, Message]> {
  try { return [r, await r.client.send(r.owner, id, text, waitS, files)] } catch (e) {
    if ((e instanceof ServerError && !notFound(e)) || !rest.length) throw e
    return sendThrough(rest, id, text, files, waitS)
  }
}

// The file is read as the form is sent, not before; the server types it by its name.
async function upload(path: string): Promise<Upload> {
  const stat = (() => { try { return statSync(path) } catch { return null } })()
  if (!stat?.isFile()) throw new Refusal(`Cannot read ${path}.`)
  if (stat.size > MAX_FILE_BYTES) throw new Refusal(`${path} is over ${MAX_FILE_MB} MB, the most a file can be.`)
  return { name: basename(path), blob: await openAsBlob(path) }
}
