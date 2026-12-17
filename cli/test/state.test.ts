import { mkdtempSync, readdirSync, readFileSync, statSync, chmodSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const failRename = vi.hoisted(() => ({ on: false }))
vi.mock('node:fs', async (orig) => {
  const fs = await orig<typeof import('node:fs')>()
  return { ...fs, renameSync: (a: string, b: string) => { if (failRename.on) throw new Error('rename failed'); fs.renameSync(a, b) } }
})
import { listAgents, readAgent, readOutbox, removeAgent, writeAgent, writeOutbox, type AgentState } from '../src/state/agents.js'
import { logins, writeLogins } from '../src/state/login.js'
import { localOwnerToken, localServerUrl, serverDir } from '../src/state/server.js'

let home: string
beforeEach(() => { home = join(mkdtempSync(join(tmpdir(), 'volo-')), 'home'); process.env.VOLO_HOME = home })
afterEach(() => { delete process.env.VOLO_HOME })

const mode = (p: string) => statSync(p).mode & 0o777
const agent: AgentState = { id: 'a-1', address: 'a@m', harness: 'claude', started: false, links: { r: { relay: 'https://r', agentToken: 'AT' } } }

test('writeLogins creates the file with mode 0600 inside a 0700 dir', () => {
  expect(logins()).toEqual([])
  writeLogins([{ relay: 'https://r', ownerToken: 't' }])
  expect(mode(home)).toBe(0o700)
  expect(mode(join(home, 'config.json'))).toBe(0o600)
  expect(logins()).toEqual([{ relay: 'https://r', ownerToken: 't' }])
})

test('the first login is saved as the one login was, and the others beside it', () => {
  const first = { relay: 'https://r', ownerToken: 't' }, second = { relay: 'https://s', ownerToken: 'u' }
  writeLogins([first])
  expect(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))).toEqual(first)
  writeLogins([first, second])
  expect(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))).toEqual({ ...first, others: [second] })
  expect(logins()).toEqual([first, second])
})

test('an agent saved with one other server, as "remote", is read with it under its host; written so, the copies waiting for it follow', () => {
  const body = { sourceId: 's', text: 'hi', createdAt: 1, origin: 'local' as const }
  const file = join(home, 'agents', 'a-1.json'), before = { local: { relay: 'http://localhost:8787', agentToken: 'L' }, remote: { relay: 'https://server.test', agentToken: 'AT' } }
  writeAgent({ ...agent, links: before })
  writeOutbox('a-1', [{ link: 'remote', body }, { link: 'local', body }])
  const links = { local: before.local, 'server.test': before.remote }
  expect(readAgent('a-1')?.links).toEqual(links)
  expect(listAgents()[0].links).toEqual(links)
  expect(JSON.parse(readFileSync(file, 'utf8')).links).toEqual(before)
  expect(readOutbox('a-1')[0].link).toBe('remote')
  writeAgent(readAgent('a-1')!)
  expect(JSON.parse(readFileSync(file, 'utf8')).links).toEqual(links)
  expect(readOutbox('a-1')).toEqual([{ link: 'server.test', body }, { link: 'local', body }])
})

test('readAgent returns undefined for a missing agent and round-trips a written one', () => {
  expect(readAgent('a-1')).toBeUndefined()
  writeAgent(agent)
  expect(readAgent('a-1')).toEqual(agent)
  expect(mode(join(home, 'agents'))).toBe(0o700)
  expect(mode(join(home, 'agents', 'a-1.json'))).toBe(0o600)
  expect(listAgents()).toEqual([agent])
  removeAgent('a-1')
  expect(readAgent('a-1')).toBeUndefined()
  expect(() => removeAgent('a-1')).not.toThrow()
})

test('writeAgent leaves no temp file behind and a crash mid-write keeps the old file', () => {
  writeAgent(agent)
  const dir = join(home, 'agents')
  expect(readdirSync(dir)).toEqual(['a-1.json'])
  failRename.on = true
  try { expect(() => writeAgent({ ...agent, started: true })).toThrow('rename failed') } finally { failRename.on = false }
  expect(readdirSync(dir)).toEqual(['a-1.json'])
  expect(JSON.parse(readFileSync(join(dir, 'a-1.json'), 'utf8')).started).toBe(false)
})

test('writeAgent removes its temp file when the rename step fails', () => {
  writeAgent(agent)
  const dir = join(home, 'agents')
  mkdirSync(join(dir, 'b-2.json'))
  expect(() => writeAgent({ ...agent, id: 'b-2' })).toThrow()
  expect(readdirSync(dir).sort()).toEqual(['a-1.json', 'b-2.json'])
})

test('listAgents skips a corrupt agent file; single reads throw naming the path but not the content', () => {
  writeAgent(agent)
  writeLogins([{ relay: 'https://r', ownerToken: 'SECRET-TOKEN' }])
  writeFileSync(join(home, 'agents', 'bad.json'), '{"ownerToken":"SECRET-TOKEN"')
  writeFileSync(join(home, 'config.json'), '{"ownerToken":"SECRET-TOKEN"')
  expect(listAgents()).toEqual([agent])
  for (const [fn, file] of [[() => readAgent('bad'), join(home, 'agents', 'bad.json')], [() => logins(), join(home, 'config.json')]] as const) {
    const err = (() => { try { fn() } catch (e) { return e as Error } })()
    expect(err?.message).toContain(file)
    expect(err?.message).not.toContain('SECRET')
  }
})

test('traversal ids are rejected before any path is built', () => {
  const outside = join(home, 'x.json')
  writeLogins([{ relay: 'r', ownerToken: 't' }])
  expect(() => readAgent('../x')).toThrow('invalid agent id')
  expect(() => removeAgent('../config')).toThrow('invalid agent id')
  expect(() => writeAgent({ ...agent, id: '../x' })).toThrow('invalid agent id')
  expect(existsSync(outside)).toBe(false)
  expect(existsSync(join(home, 'config.json'))).toBe(true)
})

test('an existing 0755 directory is tightened to 0700', () => {
  mkdirSync(home, { mode: 0o755 })
  chmodSync(home, 0o755)
  writeLogins([{ relay: 'r', ownerToken: 't' }])
  expect(mode(home)).toBe(0o700)
})

test('writeLogins with none deletes only config.json', () => {
  writeLogins([])
  writeLogins([{ relay: 'https://r', ownerToken: 't' }])
  writeAgent(agent)
  writeLogins([])
  expect(existsSync(join(home, 'config.json'))).toBe(false)
  expect(readAgent('a-1')).toEqual(agent)
})

test('localOwnerToken creates a 0600 token once and returns the same one after', () => {
  const t = localOwnerToken()
  expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(readFileSync(join(serverDir(), 'owner.env'), 'utf8')).toBe(`OWNER_TOKEN=${t}\n`)
  expect(mode(serverDir())).toBe(0o700)
  expect(mode(join(serverDir(), 'owner.env'))).toBe(0o600)
  expect(localOwnerToken()).toBe(t)
})

test('logins ignores a login to the local server', () => {
  writeLogins([{ relay: 'http://localhost:8787', ownerToken: 't' }])
  expect(logins({})).toEqual([])
  writeLogins([{ relay: 'https://r', ownerToken: 't' }])
  expect(logins({})).toEqual([{ relay: 'https://r', ownerToken: 't' }])
})

test('VOLO_SERVER_PORT, or VOLO_RELAY_PORT, its old name, changes the local server url', () => {
  expect(localServerUrl({})).toBe('http://localhost:8787')
  expect(localServerUrl({ VOLO_RELAY_PORT: '8852' })).toBe('http://localhost:8852')
  expect(localServerUrl({ VOLO_SERVER_PORT: '8851', VOLO_RELAY_PORT: '8852' })).toBe('http://localhost:8851')
})
