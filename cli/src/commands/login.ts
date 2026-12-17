import { ServerError } from '../servers/client.js'
import { setTimeout as sleep } from 'node:timers/promises'
import { cloudUrl, host } from '../state/login.js'
import { localServerPort } from '../state/server.js'
import { LOOPBACK, newClient, openUrl, parseOptions, Refusal, refuseHttp, saveLogin, UsageError, type Io } from './command.js'

export async function login(argv: string[], io: Io): Promise<number> {
  const { values, positionals } = parseOptions(argv, { host: { type: 'string' }, http: { type: 'boolean' } }, true)
  if (positionals.length) {
    throw new UsageError(positionals.length === 1 && URL.canParse(positionals[0]!)
      ? `To log in to your own server, run "volo login --host ${positionals[0]}".` : 'login takes no arguments but --host <server-url>')
  }
  return values.host === undefined ? signIn(io) : loginHost(values.host, values.http, io)
}

async function signIn(io: Io): Promise<number> {
  const url = cloudUrl(io.env), client = newClient(io, url), wait = io.sleep ?? sleep
  const start = await client.startLogin()
  io.stdout(`To sign in with GitHub, open ${start.verificationUri} and enter ${start.userCode}\n`)
  if (io.isTTY) openUrl(io, start.verificationUri)
  // GitHub says when the code expires: the server then answers with that, as a refusal.
  for (let interval = start.interval; ;) {
    await wait(interval * 1000)
    const r = await client.pollLogin(start.deviceCode).catch((e) => {
      throw e instanceof ServerError && e.status < 500 && e.detail ? new Refusal(e.detail) : e
    })
    if ('token' in r) {
      await saveLogin(io, url, r.token, r.login)
      io.stdout('Messages to your agents are kept on volo cloud in plain text for 7 days, and whoever runs it can ' +
        'read them. "volo serve" runs your own server, which keeps them with you instead.\n')
      return 0
    }
    interval = r.interval ?? interval
  }
}

async function loginHost(url: string, http: boolean | undefined, io: Io): Promise<number> {
  if (!URL.canParse(url)) throw new UsageError('--host needs a server URL')
  const { protocol, hostname, port } = new URL(url)
  if (protocol === 'http:' && LOOPBACK.includes(hostname) && Number(port || 80) === localServerPort(io.env)) {
    throw new Refusal(`${url} is this machine's own server, which needs no login. For a tunnel to another server, ` +
      'forward it to a different local port and log in to that one.')
  }
  refuseHttp(protocol, hostname, http)
  if (host(url) === 'local') throw new Refusal('volo calls this machine\'s own server "local"; reach this one by another name or by its address.')
  const token = io.env.VOLO_OWNER_TOKEN ||
    (io.isTTY && io.promptSecret ? (await io.promptSecret('Owner token:')).trim() : '')
  if (!token) throw new Refusal('No owner token: set VOLO_OWNER_TOKEN or run "volo login --host <server-url>" in a terminal.')
  try { await newClient(io, url).list(token) } catch (e) {
    if (e instanceof ServerError && e.status === 401) throw new Refusal('The server rejected the owner token (401).')
    throw e
  }
  await saveLogin(io, url, token)
  return 0
}
