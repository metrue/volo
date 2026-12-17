import { notFound } from '../servers/client.js'
import { labelled, olderServer, onEvery, UsageError, type Io } from './command.js'

export async function chat(argv: string[], io: Io): Promise<number> {
  if (argv.length) throw new UsageError('chat takes no arguments')
  let failed = false
  const unanswered = await onEvery(io, async (r) => {
    try { return (await r.client.chat(r.owner)).url } catch (e) {
      if (!notFound(e)) throw e
      io.stderr(`${olderServer(r, io.env)}\n`)
    }
  }, (r, url, width) => {
    if (url) io.stdout(labelled(r.name, url, width))
    else failed = true
  })
  io.stdout('Each link signs one browser in, once, within 5 minutes. The chat then stays at the server\'s address.\n')
  return unanswered.length || failed ? 1 : 0
}
