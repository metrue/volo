import { unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { ensureDir, home, readJson, writeJsonAtomic } from './files.js'
import { localServerUrl } from './server.js'

export type Config = { relay: string; ownerToken: string }

export const cloudUrl = (env: NodeJS.ProcessEnv) => env.VOLO_CLOUD_URL || 'https://my.volo.science'

export const isCloud = (relay: string, env: NodeJS.ProcessEnv) => relay === cloudUrl(env)

// How to log in to a server again: GitHub for volo cloud, its owner token for any other.
export const loginCommand = (relay: string, env: NodeJS.ProcessEnv) =>
  isCloud(relay, env) ? 'volo login' : `volo login --host ${relay}`

export const serverName = (relay: string, env: NodeJS.ProcessEnv) =>
  isCloud(relay, env) ? `volo cloud (${new URL(relay).host})` : relay

export const configFile = () => join(home(), 'config.json')

export const readConfig = (): Config | undefined => readJson<Config>(configFile())

// The previous local mode logged the CLI in to the local server; that login is not a remote one.
export function remoteLogin(env: NodeJS.ProcessEnv = process.env): Config | undefined {
  const config = readConfig()
  return config && config.relay !== localServerUrl(env) ? config : undefined
}

export function writeConfig(c: Config): void {
  ensureDir(home())
  writeJsonAtomic(configFile(), c)
}

export function removeConfig(): boolean {
  try { unlinkSync(configFile()); return true } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw e
  }
}
