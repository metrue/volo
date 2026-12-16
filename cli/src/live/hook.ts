// Claude Code runs the SessionStart hook only as a command: this one tells the volo claude that started the session,
// over the socket named in its argument. It prints nothing, since its output would become the session's
// context, and it never fails the session: it gives up after a second.
import { connect } from 'node:net'
import { signal, type Hook } from './hooks.js'

setTimeout(() => process.exit(0), 1000).unref()
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => { input += d })
process.stdin.on('end', () => {
  let hook: Hook
  try { hook = JSON.parse(input) as Hook } catch { process.exit(0) }
  const bridge = connect(process.argv[2] ?? '', () => bridge.end(`${JSON.stringify({ signal: signal(hook) })}\n`))
  bridge.on('close', () => process.exit(0))
  bridge.on('error', () => process.exit(0))
})
