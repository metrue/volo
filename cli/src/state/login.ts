import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { ensureDir, home, readJson, writeJsonAtomic } from './files.js'
import { localServerUrl } from './server.js'

export type Login = { relay: string; ownerToken: string }

export const cloudUrl = (env: NodeJS.ProcessEnv) => env.VOLO_CLOUD_URL || 'https://my.volo.science'

export const isCloud = (url: string, env: NodeJS.ProcessEnv) => url === cloudUrl(env)

// How to log in to a server again: GitHub for volo cloud, its owner token for any other.
export const loginCommand = (url: string, env: NodeJS.ProcessEnv) =>
  isCloud(url, env) ? 'volo login' : `volo login --host ${url}`

// What a server other than this machine's is called, in what volo prints and in what it saves.
export const host = (url: string) => new URL(url).host

export const serverName = (url: string, env: NodeJS.ProcessEnv) =>
  isCloud(url, env) ? `volo cloud (${host(url)})` : url

export const configFile = () => join(home(), 'config.json')

// The servers this machine is logged in to, the first login first: a new agent goes on that one unless told otherwise.
// The file holds the first as it did when there was one login, and the rest in others. The previous local mode
// logged the CLI in to the local server; that login is not one of them.
export function logins(env: NodeJS.ProcessEnv = process.env): Login[] {
  const config = readJson<Login & { others?: Login[] }>(configFile())
  if (!config) return []
  const { others = [], ...first } = config
  return [first, ...others].filter((l) => l.relay !== localServerUrl(env))
}

export function writeLogins([first, ...others]: Login[]): void {
  if (!first) return rmSync(configFile(), { force: true })
  ensureDir(home())
  writeJsonAtomic(configFile(), { ...first, ...(others.length && { others }) })
}

export const loginAt = (name: string, env: NodeJS.ProcessEnv) => logins(env).find((l) => host(l.relay) === name)

// A login to a server the machine is logged in to takes that login's place, and another comes after them. Returns
// whether it is the first, where new agents go.
export function addLogin(login: Login, env: NodeJS.ProcessEnv): boolean {
  const all = logins(env), i = all.findIndex((l) => host(l.relay) === host(login.relay))
  all[i < 0 ? all.length : i] = login
  writeLogins(all)
  return all[0] === login
}

export const removeLogin = (name: string, env: NodeJS.ProcessEnv) => writeLogins(logins(env).filter((l) => host(l.relay) !== name))
