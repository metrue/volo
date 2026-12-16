import type { Ask, Message } from './types.js'

// Protocol 3: a worker keeps one WebSocket to each server. It says when it is free to take a message and streams its
// turns' progress; the server pushes it the oldest queued message. Pings are answered without waking the server. A live
// agent's worker sends a note while its session cannot take a message, and null once it can; it sends it before ready
// on every new socket, and the server hands it nothing while one is set. Its asks are the permission prompts its session
// waits on, all of them each time, sent before ready on every new socket too; the server pushes it the owner's verdict.
export type WorkerFrame = { type: 'ready' } | { type: 'progress'; mid: string; lines: string[] } | { type: 'note'; text: string | null }
  | { type: 'asks'; asks: Ask[] }
export type ServerFrame = { type: 'message'; message: Message } | { type: 'verdict'; id: string; allow: boolean }

// The worker's token rides in the subprotocol list, as `bearer.<token>`: a WebSocket cannot set other headers.
export const SUBPROTOCOL = 'volo'
export const TOKEN_PREFIX = 'bearer.'
export const PING = 'ping', PONG = 'pong'
// The server closes a worker's socket with this code once another `volo up` holds the agent, or it was removed.
export const REPLACED = 4001
