import { randomBytes, randomInt } from 'node:crypto'
import { hostname } from 'node:os'
import { basename } from 'node:path'
import { NAME_RE } from '../protocol/identity.js'
import { listAgents, readAgent, startedAt, type AgentState } from '../state/agents.js'
import type { Harness } from '../protocol/types.js'
import { Refusal, UsageError, type Io } from './command.js'

// volo is Latin for "I fly": new agents are named like birds, so `volo ls` reads like a flock.
const NAME_ADJECTIVES = ['swift', 'bold', 'keen', 'brisk', 'agile', 'fleet', 'nimble', 'rapid', 'steady', 'silent',
  'golden', 'silver', 'crimson', 'azure', 'eager', 'wild', 'bright', 'vivid', 'darting', 'soaring']
const NAME_BIRDS = ['falcon', 'hawk', 'eagle', 'kite', 'martin', 'linnet', 'lark', 'heron', 'tern', 'plover',
  'raven', 'kestrel', 'osprey', 'merlin', 'finch', 'wren', 'robin', 'crane', 'ibis', 'dove']

const shortMachineName = (host: string) =>
  host.split('.')[0].toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+/, '').slice(0, 31)

// The agent's --name, if given, and its machine: --machine, else the host's name.
export function addressOf(values: { name?: string; machine?: string }, io: Io): { name?: string; machine: string } {
  const machine = (values.machine ?? shortMachineName((io.hostname ?? hostname)())).toLowerCase()
  if (!machine) throw new UsageError('Could not derive a machine name from the hostname; pass --machine')
  const name = values.name?.toLowerCase()
  if (name !== undefined && !NAME_RE.test(name)) throw new UsageError('--name must be 1-31 characters of a-z, 0-9 and -, starting with a letter or digit')
  if (!NAME_RE.test(machine)) throw new UsageError('--machine must be 1-31 characters of a-z, 0-9 and -, starting with a letter or digit')
  return { name, machine }
}

// Without --name, up resumes the agent this machine already runs for the harness in that folder, or makes a new one.
export function agentNameFor(harness: Harness, machine: string, cwd: string): string {
  const here = agentsIn(cwd, machine, (a) => !a.live && a.harness === harness)
  if (here.length > 1) {
    throw new Refusal(`Several ${harness} agents work in ${cwd}: ${here.map((a) => a.address).sort().join(', ')}. Pass --name.`)
  }
  return here.length ? nameOf(here[0]) : newName(machine)
}

// volo claude and volo pi take the folder's live agent of their harness started last that take can have, since another
// terminal may hold it, or a new one named after the folder: mile, then mile-pi, mile-pi-2 and on.
export function liveNameFor(harness: Harness, machine: string, cwd: string, take: (name: string) => boolean): string {
  const here = agentsIn(cwd, machine, (a) => Boolean(a.live) && a.harness === harness).sort((a, b) => startedAt(b.id) - startedAt(a.id))
  for (const name of here.map(nameOf)) if (take(name)) return name
  const folder = asName(basename(cwd)) ?? harness, second = `${folder}-${harness}`
  for (let n = 0; ; n++) {
    const name = n === 0 ? folder : n === 1 ? asName(second)! : `${asName(second.slice(0, 30 - String(n).length))}-${n}`
    if (!readAgent(`${name}-${machine}`) && take(name)) return name
  }
}

// Any text as an agent's name: lower case, other characters as -, at most 31.
export function asName(text: string): string | undefined {
  return text.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+/, '').slice(0, 31).replace(/-+$/, '') || undefined
}

const nameOf = (a: AgentState) => a.address.split('@')[0]
export const agentsIn = (cwd: string, machine: string, keep: (a: AgentState) => boolean) =>
  listAgents().filter((a) => keep(a) && a.cwd === cwd && a.address.endsWith(`@${machine}`))

function newName(machine: string): string {
  const pick = (words: string[]) => words[randomInt(words.length)]
  for (let i = 0; i < 100; i++) {
    const name = `volo-${pick(NAME_ADJECTIVES)}-${pick(NAME_BIRDS)}`
    if (!readAgent(`${name}-${machine}`)) return name
  }
  return `volo-${randomBytes(3).toString('hex')}`
}
