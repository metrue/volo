// A local server in a folder of its own, with agents that answer every message themselves: for tests that need a
// server and no harness. Needs the built CLI ("npm run build -w cli").
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../cli/dist/cli.js', import.meta.url))
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Starts the server on port and registers an agent on the machine "box" for each name. Resolves with the server's
// address, its owner token, the headers of an owner's JSON request, and stop(). With closing, an agent reports its
// reply as its last step too, as a harness does.
export async function standin(port, names, closing = false) {
  const home = mkdtempSync(join(tmpdir(), 'volo-standin-')), base = `http://localhost:${port}`
  const server = spawn(process.execPath, [cli, 'serve'], { env: { ...process.env, VOLO_HOME: home, VOLO_SERVER_PORT: String(port) }, stdio: 'ignore' })
  let stopped = false
  const stop = () => { stopped = true; server.kill(); rmSync(home, { recursive: true, force: true }) }
  try {
    const token = await ownerToken(home, base)
    const owner = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    for (const name of names) {
      const made = await fetch(`${base}/agents`, { method: 'POST', headers: owner, body: JSON.stringify({ name, machine: 'box', harness: 'claude', protocol: 3, rooms: true }) })
      if (!made.ok) throw new Error(`the agent ${name} was not registered: ${made.status} ${await made.text()}`)
      const { id, agentToken } = await made.json()
      answer(base, id, agentToken, closing, () => stopped)
    }
    return { base, token, owner, stop }
  } catch (e) {
    stop()
    throw e
  }
}

async function ownerToken(home, base) {
  for (let i = 0; i < 120; i++) {
    try {
      const token = /OWNER_TOKEN=(\S+)/.exec(readFileSync(join(home, 'relay/owner.env'), 'utf8'))[1]
      if ((await fetch(`${base}/agents`, { headers: { Authorization: `Bearer ${token}` } })).ok) return token
    } catch {}
    await sleep(500)
  }
  throw new Error('the local server did not start')
}

// A worker as protocol/socket.ts has it: ready, a message, its steps, the reply, ready again. In a room it answers
// the captain and passes on what the other agents post, so two of them go quiet. A message with "ask: <command>" in it
// asks the owner to run that command, as a live session does, and the reply says what they chose. It pings as a worker does, or the
// server counts it offline a minute after it last spoke, such as while "swift test" builds. A reply still on its way
// when the server is stopped is dropped.
function answer(base, id, agentToken, closing, stopped) {
  const socket = new WebSocket(`${base.replace('http', 'ws')}/agents/${id}/connect`, ['volo', `bearer.${agentToken}`])
  const ready = () => socket.send(JSON.stringify({ type: 'ready' }))
  const pings = setInterval(() => socket.send('ping'), 20_000)
  socket.onclose = () => clearInterval(pings)
  socket.onopen = ready
  const verdicts = {}
  socket.onmessage = async ({ data }) => {
    if (data === 'pong') return
    const frame = JSON.parse(data)
    if (frame.type === 'verdict') return verdicts[frame.id](frame.allow)
    const { message } = frame
    await sleep(300)
    const files = message.files?.length ? ` (${message.files.map((f) => f.name).join(', ')})` : ''
    const command = /\bask: (.+)$/m.exec(message.text)?.[1]
    socket.send(JSON.stringify({ type: 'progress', mid: message.id, lines: ['→ Read the message'] }))
    const allowed = command && await new Promise((resolve) => {
      verdicts[message.id] = resolve
      socket.send(JSON.stringify({ type: 'asks', asks: [{ id: message.id, tool: 'Bash', text: command }] }))
    })
    const reply = command ? `${allowed ? 'Ran' : 'Did not run'} ${command}`
      : !message.room ? `You said: ${message.text}${files}` : /^captain:$/m.test(message.text) ? `Heard in ${message.room}` : 'pass'
    if (closing) socket.send(JSON.stringify({ type: 'progress', mid: message.id, lines: [reply] }))
    await fetch(`${base}/agents/${id}/messages/${message.id}/reply`, { method: 'POST',
      headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ exitCode: 0, reply, stderr: '', model: 'stand-in' }) }).catch((e) => { if (!stopped()) throw e })
    ready()
  }
}
