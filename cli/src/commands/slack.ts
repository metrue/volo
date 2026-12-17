import { Desk } from '../dispatch.js'
import { call, threads } from '../slack/api.js'
import { requests, Slack } from '../slack/bot.js'
import { listen } from '../slack/socket.js'
import { logins } from '../state/login.js'
import { agentId, loggedIn, parseOptions, Refusal, UsageError, type Io } from './command.js'

const STOP_SIGNALS = ['SIGINT', 'SIGTERM'] as const

// Runs until Ctrl-C: Slack requests to the agents of one server this machine is logged in to, the first by default.
export async function slack(argv: string[], io: Io): Promise<number> {
  const { values } = parseOptions(argv, { dispatcher: { type: 'string' }, server: { type: 'string' } })
  if (!values.dispatcher) throw new UsageError('slack needs --dispatcher <name@machine>, the agent that picks who takes each request')
  const dispatcher = agentId(values.dispatcher)
  const appToken = io.env.SLACK_APP_TOKEN, botToken = io.env.SLACK_BOT_TOKEN
  if (!appToken?.startsWith('xapp-') || !botToken?.startsWith('xoxb-')) {
    throw new Refusal('Set SLACK_APP_TOKEN to the Slack app\'s app-level token (xapp-…) and SLACK_BOT_TOKEN to its bot token (xoxb-…).')
  }
  const named = values.server ?? logins(io.env)[0]?.relay
  if (!named) throw new Refusal('This machine is not logged in to a server; "volo login --host <its URL>" logs it in.')
  const server = loggedIn(named, io)
  const fetcher = io.fetch ?? fetch
  const me = await call<{ user_id: string; user: string }>(fetcher, botToken, 'auth.test')

  const stop = new AbortController()
  const onSignal = () => stop.abort()
  for (const s of STOP_SIGNALS) process.once(s, onSignal)
  io.serverStop?.addEventListener('abort', onSignal, { once: true })
  const log = (line: string) => io.stderr(`${line}\n`)
  const request = requests(new Desk(server, dispatcher, log), new Slack(fetcher, botToken, me.user_id), threads(fetcher, botToken, log))
  io.stdout(`Answering Slack as @${me.user}, for the agents on ${server.name}; ${values.dispatcher} picks who takes each request (Ctrl-C to stop).\n`)
  try {
    await listen({ appToken, fetch: fetcher, WebSocket: io.WebSocket ?? WebSocket, signal: stop.signal, sleep: io.sleep, log,
      onEvent: (e) => void request(e).catch((err: unknown) => log(`A Slack message was not read: ${(err as Error).message}`)) })
  } finally {
    for (const s of STOP_SIGNALS) process.off(s, onSignal)
    io.serverStop?.removeEventListener('abort', onSignal)
  }
  return 0
}
