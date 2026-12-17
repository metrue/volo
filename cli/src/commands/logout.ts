import { ServerError } from '../servers/client.js'
import { host, loginCommand, logins, removeLogin, serverName } from '../state/login.js'
import { loggedIn, parseOptions, Refusal, type Io } from './command.js'

// On a server with accounts the login itself ends there too; a single-owner server has no such route (404), and a login it
// already ended answers 401.
export async function logout(argv: string[], io: Io): Promise<number> {
  const { values } = parseOptions(argv, { host: { type: 'string' } })
  const all = logins(io.env).map((l) => host(l.relay))
  if (!all.length) { io.stdout('Not logged in.\n'); return 0 }
  if (all.length > 1 && values.host === undefined) {
    throw new Refusal(`This machine is logged in to ${all.join(' and ')}; say which to leave: volo logout --host <server>`)
  }
  const server = loggedIn(values.host ?? all[0], io), name = serverName(server.url, io.env)
  removeLogin(server.name, io.env)
  io.stdout(`Logged out of ${name}. Workers keep their addresses; registering new addresses there, ` +
    `rotate and rm need "${loginCommand(server.url, io.env)}" again.\n`)
  await server.client.logout(server.owner, AbortSignal.timeout(5000)).catch((e) => {
    if (!(e instanceof ServerError && e.status < 500)) {
      io.stderr(`${name} did not answer, so this login still works there until "Sign out everywhere" in its chat.\n`)
    }
  })
  return 0
}
