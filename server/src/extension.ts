import type { Limited } from '../../protocol/types'
import type { Link, Port } from './agent/agent'
import type { Store } from './agent/store'
import type { Context, Env } from './http/context'
import type { Card } from './pages/chat'

// What a server may count of its use: kinds and numbers, never any text a person or an agent wrote.
export type Counted = 'message' | 'turn' | 'copy' | 'boot' | 'file'
export type Counts = { harness?: string; version?: string; kind?: string; origin?: string; ms?: number; waitMs?: number; lines?: number; bytes?: number }

// What a server adds to the core. The core's own entry point (index.ts) installs nothing: one owner, one account ('').
// volo cloud installs its accounts and their routes from an entry point of its own. Each answer left out, or undefined, is the core's.
export type Extension = {
  // Whose objects a request's credential points at.
  accountOf?(env: Env, credential: string): string
  // Whether the request's bearer is its account's owner.
  isOwner?(c: Context): Promise<boolean> | undefined
  // Routes of its own, tried before the core's.
  route?(req: Request, url: URL, env: Env, seg: string[]): Promise<Response> | Response | undefined
  // Counts n messages, the bytes of their files and turns typed in a terminal against what the account may send, as
  // they are sent (a negative n gives them back). Limited when they would go over it, and then none is counted.
  spend?(env: Env, account: string, n: number, bytes?: number, terminal?: number): Promise<Limited | null>
  record?(env: Env, account: string | undefined, type: Counted, counts: Counts): void
  // What takes an agent's messages in place of its worker's socket.
  worker?(env: Env, store: Store, port: Port): Link | undefined
  // Its own page for a browser that is not signed in, and what it adds to the chat for an account.
  signin?(env: Env): string | undefined
  chat?: Card
}

let installed: Extension = {}
export const extend = (extension: Extension) => { installed = extension }
export const extension = () => installed
