import { ServerError } from '../servers/client.js'
import { loginCommand, readConfig, serverName, removeConfig } from '../state/login.js'
import { newClient, UsageError, type Io } from './command.js'

// On a server with accounts the login itself ends there too; a single-owner server has no such route (404), and a login it
// already ended answers 401.
export async function logout(argv: string[], io: Io): Promise<number> {
  if (argv.length) throw new UsageError('logout takes no arguments')
  const config = readConfig()
  if (!config) { io.stdout('Not logged in.\n'); return 0 }
  removeConfig()
  io.stdout(`Logged out of ${serverName(config.relay, io.env)}. Workers keep their addresses; registering new remote addresses, ` +
    `rotate and rm need "${loginCommand(config.relay, io.env)}" again.\n`)
  await newClient(io, config.relay).logout(config.ownerToken, AbortSignal.timeout(5000)).catch((e) => {
    if (!(e instanceof ServerError && e.status < 500)) {
      io.stderr(`${serverName(config.relay, io.env)} did not answer, so this login still works there until "Sign out everywhere" in its chat.\n`)
    }
  })
  return 0
}
