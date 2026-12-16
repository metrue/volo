import type { Harness } from '../protocol/types.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isSessionId = (id: string) => UUID.test(id)

export function checkSessionId(harness: Harness, id: string | undefined) {
  if (id !== undefined && !isSessionId(id)) throw new Error(`${harness} session id ${JSON.stringify(id)} is not a UUID`)
}
