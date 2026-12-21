import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { UsageError } from '../commands/command.js'
import type { ChannelFactory } from './channel.js'
import { slack } from './slack.js'

// A channel as --channel gives it: its name, and what follows it after "=". Several may be given in one, with commas.
export type ChannelSpec = { name: string; value?: string }
export const VOLO = 'volo'
// The channels volo has, beside its servers.
const BUILT_IN: Record<string, ChannelFactory> = { slack }

export function channelSpecs(given: string[] = []): ChannelSpec[] {
  return given.flatMap((g) => g.split(',')).filter(Boolean).map((s) => {
    const at = s.indexOf('=')
    return at < 0 ? { name: s } : { name: s.slice(0, at), value: s.slice(at + 1) }
  })
}

export const shownSpec = (s: ChannelSpec) => s.value === undefined ? s.name : `${s.name}=${s.value}`

// One of volo's channels, or the module of another: a path when its name has a slash, otherwise the package
// volo-channel-<name>, found from the agent's folder.
export async function loadChannel(spec: ChannelSpec, cwd: string): Promise<ChannelFactory> {
  if (Object.hasOwn(BUILT_IN, spec.name)) return BUILT_IN[spec.name]
  const path = spec.name.includes('/'), shown = path ? spec.name : `volo-channel-${spec.name}`
  let made: unknown
  try {
    const url = pathToFileURL(path ? resolve(cwd, spec.name) : createRequire(join(cwd, 'noop.js')).resolve(shown)).href
    made = (await import(url) as { default?: unknown }).default
  } catch (e) {
    throw new UsageError(`--channel ${spec.name}: ${shown} could not be loaded from ${cwd} (${(e as Error).message.split('\n')[0]})`)
  }
  if (typeof made !== 'function') throw new UsageError(`--channel ${spec.name}: its module's default export is not a function that makes a channel`)
  return made as ChannelFactory
}
