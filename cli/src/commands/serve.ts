import { join, resolve } from 'node:path'
import { serverBundle, runLocalServer, runServer } from '../servers/local.js'
import { ensureDir } from '../state/files.js'
import { localServerPort, ownerTokenIn, SERVER_PORT } from '../state/server.js'
import { LOOPBACK, parseOptions, portOption, refuseHttp, UsageError, type Io } from './command.js'

export async function serve(argv: string[], io: Io): Promise<number> {
  const { values } = parseOptions(argv,
    { url: { type: 'string' }, data: { type: 'string' }, port: { type: 'string' }, background: { type: 'boolean' },
      http: { type: 'boolean' } })
  if (values.url === undefined && values.data === undefined) {
    await runLocalServer({ bundle: io.serverBundle ?? serverBundle(), port: portOption(values.port ?? localServerPort(io.env)),
      background: values.background ?? false, signal: io.serverStop, onReady: (url) => io.stdout(`Server running at ${url} (Ctrl-C to stop)\n`) })
    return 0
  }
  if (!values.url || !URL.canParse(values.url)) throw new UsageError('--url needs the address other machines reach this server at, like https://volo.example.com')
  const url = new URL(values.url)
  refuseHttp(url.protocol, url.hostname, values.http)
  if (url.pathname !== '/' || url.search || url.hash) throw new UsageError(`--url is the server's address alone: ${url.origin}`)
  if (!values.data) throw new UsageError('--data needs the folder that keeps the server\'s agents, messages and owner token')
  const port = portOption(values.port ?? SERVER_PORT), data = resolve(values.data)
  const token = io.env.VOLO_OWNER_TOKEN, held = token ? 'VOLO_OWNER_TOKEN' : join(data, 'owner.env')
  const http = url.protocol === 'http:' && !LOOPBACK.includes(url.hostname)
  ensureDir(data)
  await runServer({ bundle: io.serverBundle ?? serverBundle(), host: '0.0.0.0', port, url: url.origin, state: join(data, 'state'),
    bindings: { OWNER_TOKEN: token || ownerTokenIn(data), ...(http && { HTTP: '1' }) }, signal: io.serverStop,
    onReady: () => io.stdout(`Server running at ${url.origin}, on port ${port}, keeping its state in ${data} (Ctrl-C to stop).\n` +
      `Log in from each machine with "volo login --host ${url.origin}${http ? ' --http' : ''}" and the owner token in ${held}.\n`) })
  return 0
}
