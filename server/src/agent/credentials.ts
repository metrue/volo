import { newSecret, safeEqualHex, sha256Hex } from '../secrets'
import type { Store } from './store'

// The agent token lets its worker in; the link key opens its page. Only their hashes are stored. Callers hash before
// they read or write: an await between a check and the write it decides would let another request in between.
export type Credential = 'agent' | 'link'
export type Issued = { secret: string; hash: string }

const HASH_KEY: Record<Credential, string> = { agent: 'agentHash', link: 'linkHash' }

// On a server with accounts each credential starts with its account: <account>.<secret> (accountIn reads it back).
export async function issue(account = ''): Promise<Issued> {
  const secret = (account && `${account}.`) + newSecret()
  return { secret, hash: await sha256Hex(secret) }
}

export const accountIn = (credential: string) => credential.slice(0, credential.indexOf('.'))

export class Credentials {
  constructor(private store: Store) {}

  holds(kind: Credential, hash: string): boolean {
    const stored = this.store.meta(HASH_KEY[kind])
    return stored !== undefined && safeEqualHex(hash, stored)
  }

  save(kind: Credential, issued: Issued) {
    this.store.setMeta(HASH_KEY[kind], issued.hash)
  }
}
