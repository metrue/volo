export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,30}$/

export function agentIdentity(name: string, machine: string): { address: string; id: string } | { error: string } {
  const n = name.toLowerCase(), m = machine.toLowerCase()
  if (!NAME_RE.test(n)) return { error: 'invalid name' }
  if (!NAME_RE.test(m)) return { error: 'invalid machine' }
  return { address: `${n}@${m}`, id: `${n}-${m}` }
}
