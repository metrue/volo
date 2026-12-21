import { once } from 'node:events'
import { answer, Desk } from '../dispatch.js'
import { call, threads, type Threads } from '../slack/api.js'
import { requests, Slack, type Taker } from '../slack/bot.js'
import { Mailboxes, Mailroom, mailServer, type Postman } from '../slack/mailbox.js'
import { listen } from '../slack/socket.js'
import { logins } from '../state/login.js'
import { agentId, loggedIn, parseOptions, portOption, Refusal, UsageError, type Io } from './command.js'

const STOP_SIGNALS = ['SIGINT', 'SIGTERM'] as const
const STEP_EVERY_MS = 5000

type Log = (line: string) => void
type Taking = { desk: Taker; serves: string; close?: () => void }

// Runs until Ctrl-C: Slack requests to the agents of one server this machine is logged in to, the first by default, or
// with --mailbox to agents that pull them from the bot itself.
export async function slack(argv: string[], io: Io): Promise<number> {
  const { values } = parseOptions(argv, { dispatcher: { type: 'string' }, server: { type: 'string' }, mailbox: { type: 'string' } })
  if (!values.dispatcher === !values.mailbox) {
    throw new UsageError('slack needs --dispatcher <name@machine>, the agent that picks who takes each request, ' +
      'or --mailbox <port>, where agents pull their requests from the bot')
  }
  const appToken = io.env.SLACK_APP_TOKEN, botToken = io.env.SLACK_BOT_TOKEN
  if (!appToken?.startsWith('xapp-') || !botToken?.startsWith('xoxb-')) {
    throw new Refusal('Set SLACK_APP_TOKEN to the Slack app\'s app-level token (xapp-…) and SLACK_BOT_TOKEN to its bot token (xoxb-…).')
  }
  const fetcher = io.fetch ?? fetch
  const log: Log = (line) => io.stderr(`${line}\n`)
  const thread = threads(fetcher, botToken, log)
  // A missing login is refused before Slack is asked anything, and the mailboxes take their port once Slack has answered.
  const onServer = values.dispatcher ? serverDesk(values.dispatcher, values.server, io, log) : undefined
  const me = await call<{ user_id: string; user: string }>(fetcher, botToken, 'auth.test')
  const reader = new Slack(fetcher, botToken, me.user_id)
  const { desk, serves, close } = onServer ?? await mailboxes(portOption(values.mailbox!), thread, reader, log)

  const stop = new AbortController()
  const onSignal = () => stop.abort()
  for (const s of STOP_SIGNALS) process.once(s, onSignal)
  io.serverStop?.addEventListener('abort', onSignal, { once: true })
  const request = requests(desk, reader, thread)
  io.stdout(`Answering Slack as @${me.user}, ${serves} (Ctrl-C to stop).\n`)
  try {
    await listen({ appToken, fetch: fetcher, WebSocket: io.WebSocket ?? WebSocket, signal: stop.signal, sleep: io.sleep, log,
      onEvent: (e) => void request(e).catch((err: unknown) => log(`A Slack message was not read: ${(err as Error).message}`)) })
  } finally {
    for (const s of STOP_SIGNALS) process.off(s, onSignal)
    io.serverStop?.removeEventListener('abort', onSignal)
    close?.()
  }
  return 0
}

function serverDesk(dispatcher: string, named: string | undefined, io: Io, log: Log): Taking {
  const id = agentId(dispatcher)
  const url = named ?? logins(io.env)[0]?.relay
  if (!url) throw new Refusal('This machine is not logged in to a server; "volo login --host <its URL>" logs it in.')
  const server = loggedIn(url, io)
  return { desk: new Desk(server, id, log), serves: `for the agents on ${server.name}; ${dispatcher} picks who takes each request` }
}

// The mailboxes, and the port their agents pull from. What an agent is on is shown under its thread, a step at most
// every few seconds, which Slack's rate limits allow.
async function mailboxes(port: number, thread: Threads, slack: Slack, log: Log): Promise<Taking> {
  const shown = new Map<string, number>()
  const room = new Mailroom(new Mailboxes(), { said: (at, before) => slack.said(at, before), say: (at, text) => thread(at.channel, at.thread).say(text) }, log)
  const post: Postman = {
    pulled: (m) => thread(m.channel, m.thread).show(`has ${m.agent} working on it`),
    async stepped(m, line) {
      if (Date.now() - (shown.get(m.id) ?? 0) < STEP_EVERY_MS) return
      shown.set(m.id, Date.now())
      await thread(m.channel, m.thread).show(`has ${m.agent} working on it: ${line.slice(0, 100)}`)
    },
    async replied(m, r) {
      shown.delete(m.id)
      await thread(m.channel, m.thread).say(answer(m.agent, r.error ?? (r.exitCode === 0 ? undefined : `exit ${r.exitCode}`), r.reply))
    },
  }
  const server = mailServer(room, post, log).listen(port)
  await once(server, 'listening').catch((err: Error) => { throw new Refusal(`The mailboxes cannot take port ${port}: ${err.message}`) })
  return { desk: room, close: () => { server.close(); server.closeAllConnections() }, serves: `for the agents that pull their requests from port ${port}` }
}
