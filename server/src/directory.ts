import { DurableObject } from 'cloudflare:workers'
import { accept, answerPings, closeAll, sendAll } from './agent/sockets'
import type { Env } from './http/context'
import { logError, refuse } from './http/respond'
import { GONE, type AgentsFrame } from './pages/live'
import { issue } from './agent/credentials'
import { isOwner } from './http/owner'
import { bearerToken, SESSION_MS, sessionOf } from './http/request'
import { MAX_ROOMS, ROOM_AGENTS } from '../../protocol/limits'
import type { Usage } from '../../protocol/types'
import { push, type Device, type Note } from './push'
import { sha256Hex } from './secrets'

const SIGNIN_MS = 5 * 60_000, MAX_DEVICES = 10
// Each is stored by its hash, until it expires; the CLI's credentials, which a server with accounts issues, do not.
type Held = 'credential' | 'signin' | 'session'

// The agents of one account, or of a single-owner server, and who may reach them: the chat's sign-in codes and
// sessions. A server with accounts adds to it in a subclass.
export class Directory extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    answerPings(ctx)
  }

  protected get kv() { return this.ctx.storage.kv }

  protected ids(): string[] {
    return this.kv.get<string[]>('ids') ?? []
  }

  private save(ids: string[]) {
    this.kv.put('ids', ids)
    this.tell()
  }

  // What the account may send and has sent today, where that is limited.
  protected report(): Usage | null { return null }

  // Whether a bearer token opens the chat's socket: the owner's does.
  protected opens(authorization: string | null, _hash: string): Promise<boolean> | boolean {
    return isOwner(authorization, this.env.OWNER_TOKEN)
  }

  // Open chat pages are pushed the agents' ids and the account's use whenever either changes.
  private frame() {
    return JSON.stringify({ type: 'agents', ids: this.ids(), rooms: Object.keys(this.roomsHeld()), usage: this.report() } satisfies AgentsFrame)
  }

  protected tell() {
    sendAll(this.ctx.getWebSockets(), this.frame())
  }

  // Lists the agent, and says whether it is new.
  async admit(id: string): Promise<'new' | 'known'> {
    const ids = this.ids()
    if (ids.includes(id)) return 'known'
    this.save([...ids, id])
    return 'new'
  }

  protected async grant(kind: Held, until: number): Promise<string> {
    const issued = await issue(this.kv.get<string>('account'))
    this.kv.put(`${kind}:${issued.hash}`, until)
    return issued.secret
  }

  protected holds(kind: Held, hash: string): boolean {
    return (this.kv.get<number>(`${kind}:${hash}`) ?? 0) > Date.now()
  }

  // Every one of these kinds, or only those expired by then.
  protected drop(kinds: Held[], expiredBy?: number) {
    for (const kind of kinds)
      for (const [key, until] of this.kv.list<number>({ prefix: `${kind}:` })) if (expiredBy === undefined || until < expiredBy) this.kv.delete(key)
  }

  // The devices the app asked to be notified on, at most MAX_DEVICES: the one enlisted longest ago makes room.
  async enlist(token: string, device: Device): Promise<void> {
    const listed = [...this.kv.list<Device & { at: number }>({ prefix: 'device:' })].filter(([key]) => key !== `device:${token}`)
    for (const [key] of listed.sort((a, b) => b[1].at - a[1].at).slice(MAX_DEVICES - 1)) this.kv.delete(key)
    this.kv.put(`device:${token}`, { ...device, at: Date.now() })
  }

  async delist(token: string): Promise<void> {
    this.kv.delete(`device:${token}`)
  }

  // Tells every device that a message settled or a session asks, and forgets the ones Apple says are gone.
  async notify(note: Note): Promise<void> {
    await Promise.all([...this.kv.list<Device>({ prefix: 'device:' })].map(async ([key, device]) => {
      const sent = await push(this.env, key.slice('device:'.length), device, note).catch(logError)
      if (sent === 'gone') this.kv.delete(key)
    }))
  }

  async remove(id: string): Promise<string | undefined> {
    const rooms = this.roomsHeld(), name = Object.keys(rooms).find((n) => rooms[n].includes(id))
    if (name) this.kv.put('rooms', { ...rooms, [name]: rooms[name].filter((x) => x !== id) })
    this.save(this.ids().filter((x) => x !== id))
    return name
  }

  private roomsHeld(): Record<string, string[]> {
    return this.kv.get<Record<string, string[]>>('rooms') ?? {}
  }

  // Each room's agents, by id. An agent is in one room at most.
  async rooms(): Promise<Record<string, string[]>> {
    return this.roomsHeld()
  }

  // Moves agents into a room, made if it is new, and answers the rooms they left, each with the agents it lost.
  async enter(name: string, ids: string[]): Promise<{ left: Record<string, string[]> } | { error: string }> {
    const rooms = this.roomsHeld(), agents = [...new Set([...(rooms[name] ?? []), ...ids])]
    if (!(name in rooms) && Object.keys(rooms).length >= MAX_ROOMS) return { error: `A server holds at most ${MAX_ROOMS} rooms.` }
    if (agents.length > ROOM_AGENTS) return { error: `A room holds at most ${ROOM_AGENTS} agents.` }
    const left: Record<string, string[]> = {}
    for (const other of Object.keys(rooms)) {
      const gone = other === name ? [] : rooms[other].filter((id) => ids.includes(id))
      if (!gone.length) continue
      left[other] = gone
      rooms[other] = rooms[other].filter((id) => !ids.includes(id))
    }
    this.kv.put('rooms', { ...rooms, [name]: agents })
    if (!(name in rooms)) this.tell()
    return { left }
  }

  async exit(name: string, ids: string[]): Promise<void> {
    const rooms = this.roomsHeld()
    this.kv.put('rooms', { ...rooms, [name]: rooms[name].filter((id) => !ids.includes(id)) })
  }

  async closeRoom(name: string): Promise<boolean> {
    const { [name]: closed, ...rooms } = this.roomsHeld()
    if (!closed) return false
    this.kv.put('rooms', rooms)
    this.tell()
    return true
  }

  async list(): Promise<string[]> {
    return this.ids()
  }

  // A sign-in code is redeemed once, within 5 minutes, for a session: the browser keeps the session in a cookie for 30
  // days. Issuing a code ends no one else's session.
  async issueSignin(): Promise<string> {
    this.drop(['signin', 'session'], Date.now())
    return this.grant('signin', Date.now() + SIGNIN_MS)
  }

  // The code is deleted before the await that mints the session, so it is redeemed once.
  async redeem(code: string): Promise<string | null> {
    const key = `signin:${await sha256Hex(code)}`
    const until = this.kv.get<number>(key)
    if (until === undefined) return null
    this.kv.delete(key)
    if (until < Date.now()) return null
    return this.startSession()
  }

  async startSession(): Promise<string> {
    return this.grant('session', Date.now() + SESSION_MS)
  }

  async acceptsSession(session: string): Promise<boolean> {
    return this.holds('session', await sha256Hex(session))
  }

  async endSession(session: string): Promise<void> {
    const hash = await sha256Hex(session)
    this.kv.delete(`session:${hash}`)
    closeAll(this.ctx.getWebSockets(hash), GONE, 'signed out')
  }

  // The chat's WebSocket, opened with its session, or an app's with the owner's token: it is pushed the agents' ids,
  // now and whenever they change, and watches each agent on its own socket. Signing out what opened it closes it.
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response(null, { status: 426 })
    const authorization = request.headers.get('Authorization'), token = bearerToken(authorization)
    const secret = token || sessionOf(request), hash = secret && await sha256Hex(secret)
    const held = hash && (token ? await this.opens(authorization, hash) : this.holds('session', hash))
    if (!held) return refuse(GONE, 'signed out')
    const [server, response] = accept(this.ctx, hash)
    server.send(this.frame())
    return response
  }
}
