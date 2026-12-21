import { duration, iso } from '../protocol/time.js'
import type { AgentStatus } from '../protocol/types.js'
import { channelSpecs } from '../channels/index.js'
import { runningWorkers } from '../servers/local.js'
import { listAgents } from '../state/agents.js'
import { agentId, chatLink, labelled, onEvery, parseOptions, printJson, Refusal, UsageError, type Io } from './command.js'

// channels: its channels beside servers, which only say whether its worker runs here.
type Agent = { id: string; address: string; harness: string; cwd?: string; live?: boolean
  links: Record<string, { url: string; status?: AgentStatus }>; channels?: string[]; running?: boolean }
type Answered = (link: string, url: string) => boolean
type Listed = ReturnType<typeof describe>

export async function ls(argv: string[], io: Io): Promise<number> {
  const { values, positionals } = parseOptions(argv, { long: { type: 'boolean', short: 'l' }, json: { type: 'boolean' } }, true)
  if (positionals.length > 1) throw new UsageError('ls takes at most one address')
  const only = positionals.length ? agentId(positionals[0]) : undefined
  const { agents, unanswered, answered } = await gather(io, only)
  if (!agents.length) {
    if (only) {
      if (unanswered.length) return 1
      throw new Refusal(`${positionals[0]} is not one of your agents; "volo ls" lists them.`)
    }
    if (values.json) printJson(io, [])
    else io.stdout('No agents yet; start one with "volo up <claude|codex|pi|cursor>".\n')
    return 0
  }
  const listed = agents.map((a) => describe(a, answered))
  if (values.json) printJson(io, only ? asJson(listed[0]) : listed.map(asJson))
  else if (values.long || only) io.stdout(listed.map(details).join('\n'))
  else table(io, listed)
  return 0
}

// The agents saved here, merged with what each server says of its own.
async function gather(io: Io, only?: string) {
  const wanted = (id: string) => !only || id === only
  const saved = listAgents().filter((a) => wanted(a.id))
  const running = new Set(saved.some((a) => a.channels) ? runningWorkers().flatMap((w) => w.id ?? []) : [])
  const agents = new Map<string, Agent>(saved.map((a) => [a.id,
    { id: a.id, address: a.address, harness: a.harness, cwd: a.cwd, live: a.live, channels: a.channels, running: running.has(a.id),
      links: Object.fromEntries(Object.entries(a.links).map(([link, l]) => [link, { url: l.relay }])) }]))
  const heard = new Set<string>()
  const unanswered = await onEvery(io, (r) => r.client.list(r.owner), (r, list) => {
    heard.add(r.url)
    for (const s of list.filter((s) => wanted(s.id))) {
      const prev = agents.get(s.id)
      agents.set(s.id, { ...prev, id: s.id, address: s.address, harness: s.harness, cwd: s.cwd ?? prev?.cwd, live: s.live || prev?.live,
        links: { ...prev?.links, [r.name]: { url: r.url, status: s } } })
    }
  }, only).catch((e: unknown): string[] => { if (e instanceof Refusal && agents.size) return []; throw e })
  // Only a server that answered can say an agent is not online on it; a local server that is not running stopped them all.
  const answered: Answered = (link, url) => link === 'local' ? !unanswered.includes(link) : heard.has(url)
  return { agents: [...agents.values()], unanswered, answered }
}

function describe(a: Agent, answered: Answered) {
  const presence = Object.entries(a.links).map(([link, { url, status }]) => {
    // A terminal session that takes no message says why, and one that is gone was closed. The local server holds only
    // this machine's agents, so one not online there is stopped.
    const offline = a.live ? 'closed' : link === 'local' ? 'stopped' : 'offline'
    const state = status?.online ? 'online' : status?.note ? 'held' : status || answered(link, url) ? offline : 'unknown'
    const since = status && !status.online && status.lastSeen
    return { link, state, chat: chatLink(url, a.id), lastSeen: iso(since || undefined), detail: since ? `${state} since ${utc(since)}` : state }
  }).concat(channelSpecs(a.channels).map(({ name, value = '' }) => {
    const state = a.running ? 'online' : 'stopped'
    return { link: name, state, chat: value, lastSeen: undefined, detail: state }
  }))
  const known = Object.values(a.links).flatMap((l) => l.status ?? [])
  const started = known.flatMap((s) => s.online && s.startedAt ? [s.startedAt] : [])
  const latest = (key: 'model' | 'workdir' | 'sandbox' | 'about') => (known.find((s) => s.online && s[key]) ?? known.find((s) => s[key]))?.[key] ?? ''
  const startedAt = started.length ? Math.max(...started) : undefined
  return { ...a, note: known.find((s) => s.note)?.note ?? '',
    presence, status: summary(presence), model: latest('model'), workdir: latest('workdir'), sandbox: latest('sandbox'), about: latest('about'),
    startedAt, up: startedAt ? duration(Date.now() - startedAt) : '',
    inbox: known.length ? known.reduce((n, s) => n + s.queued, 0) : undefined }
}

function summary(presence: Array<{ link: string; state: string }>): string {
  const agree = new Set(presence.map((p) => p.state)).size <= 1
  return agree ? presence[0]?.state ?? '' : presence.map((p) => `${p.link} ${p.state}`).join(', ')
}

function table(io: Io, agents: Listed[]) {
  const rows = [['NAME', 'HARNESS', 'MODEL', 'STATUS', 'UP', 'INBOX'],
    ...agents.map((a) => [a.address, shownHarness(a), a.model, a.status, a.up, String(a.inbox ?? '')])]
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)))
  for (const r of rows) io.stdout(`${r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd()}\n`)
}

function details(a: Listed): string {
  const width = Math.max(...a.presence.map((p) => p.detail.length))
  const lines = [['about', a.about], ['harness', shownHarness(a)], ['model', a.model], ['folder', a.cwd], ['works in', a.workdir], ['sandbox', a.sandbox],
    ['status', [a.status, a.up && `up ${a.up}`, a.inbox !== undefined && `${a.inbox} in inbox`].filter(Boolean).join(', ')], ['note', a.note],
    ...a.presence.map((p) => [p.link, `${p.detail.padEnd(width)}  ${p.chat}`])]
  const shown = lines.filter(([, v]) => v), longest = Math.max(8, ...shown.map(([k]) => k!.length))
  return `${a.address}\n${shown.map(([k, v]) => `  ${labelled(k!, v!, longest)}`).join('')}`
}

const shownHarness = (a: Listed) => a.live ? `${a.harness} (terminal)` : a.harness

function asJson(a: Listed) {
  return { address: a.address, harness: a.harness, live: Boolean(a.live), model: a.model || undefined, folder: a.cwd,
    worksIn: a.workdir || undefined, sandbox: a.sandbox || undefined, about: a.about || undefined, status: a.status, startedAt: iso(a.startedAt), inbox: a.inbox, note: a.note || undefined,
    links: a.presence.map(({ link, state, chat, lastSeen }) => ({ link, state, chat, lastSeen })) }
}

const utc = (t: number) => `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`
