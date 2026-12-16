import type { Agent } from '../agent/agent'
import type { Directory } from '../directory'
import type { Room } from '../room'

export type Env = {
  AGENT: DurableObjectNamespace<Agent>
  DIRECTORY: DurableObjectNamespace<Directory>
  ROOM: DurableObjectNamespace<Room>
  OWNER_TOKEN?: string
  // Set by "volo serve --url <http url> --http": the server's address is plain http, on a private network.
  HTTP?: string
  // Set on the local server only (cli/src/servers/local.ts): it refuses a room to an agent with a remote address.
  LOCAL?: string
  MAX_WAIT_S?: string
  // Notifications to the app (server/src/push.ts): Apple's key (a Worker secret), its id, the team's id and the app's
  // bundle id, and Apple's service, unless tests point it at a fake.
  APNS_KEY?: string
  APNS_KEY_ID?: string
  APNS_TEAM_ID?: string
  APNS_TOPIC?: string
  APNS_API?: string
}

// account: whose objects the request's credential points at (the extension's accountOf); a single-owner server has
// one account, ''.
export type Context = { req: Request; url: URL; env: Env; account: string }

// A single-owner server keeps the names it had before accounts.
export const agent = (env: Env, account: string, id: string) => env.AGENT.get(env.AGENT.idFromName(account ? `${account}/${id}` : id))
export const directory = (env: Env, account: string) => env.DIRECTORY.get(env.DIRECTORY.idFromName(account ? `dir/${account}` : 'directory'))
export const room = (env: Env, account: string, name: string) => env.ROOM.get(env.ROOM.idFromName(account ? `${account}/${name}` : name))
