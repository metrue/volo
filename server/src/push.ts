import type { Env } from './http/context'
import { logError } from './http/respond'

// Notifications to the app, through Apple's push service. They say who answered, or asks for a permission, and never
// what: the app reads the rest from the server itself, so nothing a server stores sealed would have to be opened to notify.

// On only where the operator set Apple's key: its PEM (a Worker secret), its id, the team's id and the app's bundle id.
export const pushOn = (env: Env) => !!(env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID && env.APNS_TOPIC)

// A device's token is Apple's, in hex. Its build says which of Apple's two services knows it, and the server's origin
// tells the app which of its servers the notification is from.
export const DEVICE_RE = /^[0-9a-f]{64,200}$/
export type Device = { sandbox: boolean; relay: string }
export type Note = { agent: string; address: string } & ({ message: string; failed: boolean } | { ask: string })

const b64url = (bytes: ArrayBuffer | string) =>
  btoa(typeof bytes === 'string' ? bytes : String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

// Apple refuses a token older than an hour, and one made again within 20 minutes.
const TOKEN_MS = 40 * 60_000
let signed: { token: string; at: number; key: string } | undefined

async function bearer(env: Env): Promise<string> {
  if (signed && signed.key === env.APNS_KEY_ID && Date.now() - signed.at < TOKEN_MS) return signed.token
  const der = Uint8Array.from(atob(env.APNS_KEY!.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const at = Date.now()
  const claims = `${b64url(JSON.stringify({ alg: 'ES256', kid: env.APNS_KEY_ID }))}.${b64url(JSON.stringify({ iss: env.APNS_TEAM_ID, iat: Math.floor(at / 1000) }))}`
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(claims))
  signed = { token: `${claims}.${b64url(signature)}`, at, key: env.APNS_KEY_ID! }
  return signed.token
}

// The alert names its words by key, and the app holds them in each language.
// Tells one device. "gone" is Apple saying the token will never work again, so the server forgets it.
export async function push(env: Env, token: string, device: Device, note: Note): Promise<'sent' | 'gone' | 'failed'> {
  const host = env.APNS_API ?? (device.sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com')
  const res = await fetch(`${host}/3/device/${token}`, {
    method: 'POST',
    headers: { authorization: `bearer ${await bearer(env)}`, 'apns-topic': env.APNS_TOPIC!, 'apns-push-type': 'alert',
      'apns-collapse-id': 'ask' in note ? note.ask : note.message },
    body: JSON.stringify({
      aps: { alert: { title: note.address, 'loc-key': 'ask' in note ? 'Asking' : note.failed ? 'Failed' : 'Replied' }, sound: 'default',
        'thread-id': note.agent },
      relay: device.relay, agent: note.agent, ...'ask' in note ? { ask: note.ask } : { message: note.message },
    }),
  })
  if (res.ok) return 'sent'
  const reason = (await res.json().catch(() => ({})) as { reason?: string }).reason
  if (res.status === 410 || reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic') return 'gone'
  logError(`push refused: ${res.status} ${reason ?? ''}`)
  return 'failed'
}
