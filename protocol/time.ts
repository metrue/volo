// How long something has lasted, the way volo ls and the chat say it: 1d 2h, 3h 5m, 4m, 30s.
export function duration(ms: number): string {
  const m = Math.floor(ms / 60_000), h = Math.floor(m / 60), d = Math.floor(h / 24)
  return d ? `${d}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : m ? `${m}m` : `${Math.floor(ms / 1000)}s`
}

export const iso = (t?: number | null) => t ? new Date(t).toISOString() : undefined
