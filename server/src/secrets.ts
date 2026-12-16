export function newSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// An account's id: 12 of [a-z0-9], so it can lead a credential and name objects.
export const ACCOUNT_RE = /^[a-z0-9]{12}$/
const ACCOUNT_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'
export const newAccount = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => ACCOUNT_CHARS[b % ACCOUNT_CHARS.length]).join('')

const bytes = (s: string) => new TextEncoder().encode(s)
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')

export async function sha256Hex(s: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', bytes(s)))
}

export async function hmacHex(key: string, s: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', bytes(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', k, bytes(s)))
}

export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
