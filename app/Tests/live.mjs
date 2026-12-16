// Runs the app's tests against a real server: a local server with agents that answer every message themselves, one of
// them in a room, and "swift test" handed the server and its owner token.
//   node Tests/live.mjs        (from app/, after "npm run build -w cli")
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { standin } from '../../scripts/standin.mjs'

const app = join(dirname(fileURLToPath(import.meta.url)), '..')
const server = await standin(8797, ['api', 'docs', 'mate'])
let status = 1
try {
  const room = await fetch(`${server.base}/d/rooms/web`, { method: 'PUT', headers: server.owner, body: JSON.stringify({ add: ['mate-box'] }) })
  if (!room.ok) throw new Error(`the room was not made: ${room.status} ${await room.text()}`)
  const tests = spawn('swift', ['test', ...process.argv.slice(2)], { cwd: app, stdio: 'inherit', env: { ...process.env, VOLO_LIVE_SERVER: server.base, VOLO_LIVE_TOKEN: server.token } })
  status = await new Promise((done) => tests.on('exit', (code) => done(code ?? 1)))
} finally {
  server.stop()
}
process.exit(status)
