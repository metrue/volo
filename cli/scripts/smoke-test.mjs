// Drives an installed volo's local server and CLI for real: an agent is registered, and the CLI sends it a message
// and lists it as queued; then a worker, whose harness is a stand-in claude that echoes, answers a message sent to it,
// and two of them take turns in a room until it pauses. Last, volo claude joins the stand-in as a terminal session
// through the hooks and channel volo gives it, answers a message, and ends with its exit code. Then volo serve runs a
// server for other machines, this one logs in to it, and its agent answers a POST to its address there, the key in a header.
// Usage: node scripts/smoke-test.mjs <npm tarball> | --volo <installed binary>
// Given a tarball, it installs it in a temporary prefix the way a user would.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const fail = (message) => { throw new Error(`smoke test: ${message}`) }
const [arg, given] = process.argv.slice(2)
if (!arg) fail('usage: smoke-test.mjs <npm tarball> | --volo <installed binary>')
const scratch = mkdtempSync(join(tmpdir(), 'volo-smoke-'))
let bin
if (arg === '--volo') bin = resolve(given)
else {
  execFileSync('npm', ['install', '--global', '--silent', '--prefer-offline', '--no-audit', '--no-fund',
    '--prefix', join(scratch, 'prefix'), resolve(arg)])
  bin = join(scratch, 'prefix', 'bin', 'volo')
}

// Below the ephemeral ranges (Linux 32768+, macOS 49152+): each workerd start takes ephemeral ports of its own, and one
// of them may be this port or the next, which the served section uses.
const home = join(scratch, 'home'), port = String(20000 + Math.floor(Math.random() * 12000))
const env = { ...process.env, VOLO_HOME: home, VOLO_SERVER_PORT: port }
const volo = (...args) => execFileSync(bin, args, { env, encoding: 'utf8' }).trim()
async function until(met, failure) {
  for (const deadline = Date.now() + 30_000; !met();) {
    if (Date.now() > deadline) fail(failure())
    await sleep(200)
  }
}
const printed = (child) => { let text = ''; child.stdout.on('data', (d) => { text += d }); return () => text }
const ownerToken = (dir) => /^OWNER_TOKEN=(\S+)$/m.exec(readFileSync(join(dir, 'owner.env'), 'utf8'))[1]
const online = (name, said = () => '') => until(() => new RegExp(`^${name}@ci\\s.*\\bonline\\b`, 'm').test(volo('ls')),
  () => `${name}@ci did not come online:\n${said()}${volo('ls')}`)
const packed = JSON.parse(readFileSync(join(realpathSync(bin), '..', '..', 'package.json'), 'utf8')).version
if (volo('--version') !== packed) fail(`--version printed ${volo('--version')}, the package is ${packed}`)

const server = spawn(bin, ['serve'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
const exited = new Promise((done) => server.on('exit', (code, signal) => done(code ?? signal)))
let worker, detachedPid, served, servedWorker
async function stopDetached() {
  if (!detachedPid) return
  try { process.kill(detachedPid, 'SIGTERM') } catch (error) { if (error.code !== 'ESRCH') throw error }
  const record = join(home, 'relay', 'workers', String(detachedPid))
  const deadline = Date.now() + 10_000
  while (existsSync(record) && Date.now() < deadline) await sleep(100)
  if (existsSync(record)) fail('the detached worker did not unregister after SIGTERM')
  detachedPid = undefined
}
try {
  await new Promise((ready, reject) => {
    server.stdout.on('data', (d) => String(d).includes('Server running') && ready())
    exited.then((code) => reject(new Error(`smoke test: the server exited (${code}) before it was ready`)))
    setTimeout(() => reject(new Error('smoke test: the server was not ready within 60 s')), 60_000).unref()
  })
  const token = ownerToken(join(home, 'relay'))
  const res = await fetch(`http://localhost:${port}/agents`, { method: 'POST', body: JSON.stringify(
    { name: 'smoke', machine: 'ci', harness: 'claude' }),
  headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' } })
  if (!res.ok) fail(`registering an agent answered ${res.status}`)
  if ((await fetch((await res.json()).url)).status !== 200) fail('the agent page did not answer 200')
  volo('send', 'smoke@ci', 'hello', '--no-wait')
  if (!/^smoke@ci\s.*\s1$/m.test(volo('ls'))) fail(`"volo ls" does not show the queued message:\n${volo('ls')}`)

  const stub = join(scratch, 'stub'), work = join(scratch, 'work')
  mkdirSync(stub)
  mkdirSync(work)
  // Run by volo claude, the stand-in is a session: it runs volo's SessionStart hook and channel as Claude Code would,
  // answers each message through the HTTP hooks, and exits with 7 after "bye".
  writeFileSync(join(stub, 'claude'), `#!/usr/bin/env node
import { execSync, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const given = (name) => process.argv.find((a) => a.startsWith('--' + name + '='))?.slice(name.length + 3)
if (!given('mcp-config')) {
  let text = ''
  process.stdin.on('data', (d) => { text += d }).on('end', () => console.log(JSON.stringify({ type: 'result', result: 'echo: ' + text.split('\\n')[0] })))
} else {
  const { hooks } = JSON.parse(readFileSync(given('settings'), 'utf8')), { volo } = JSON.parse(readFileSync(given('mcp-config'), 'utf8')).mcpServers
  const hook = (h) => fetch(hooks.Stop[0].hooks[0].url, { method: 'POST', body: JSON.stringify({ session_id: 's', cwd: process.cwd(), ...h }) })
  execSync(hooks.SessionStart[0].hooks[0].command, { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', model: 'stand-in' }) })
  const channel = spawn(volo.command, volo.args, { stdio: ['pipe', 'pipe', 'inherit'] })
  for (const m of [{ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, { method: 'notifications/initialized' }]) {
    channel.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n')
  }
  let turns = 0
  createInterface({ input: channel.stdout }).on('line', async (line) => {
    const { method, params } = JSON.parse(line)
    if (method !== 'notifications/claude/channel') return
    const prompt_id = 'p' + ++turns
    await hook({ hook_event_name: 'UserPromptSubmit', prompt_id, prompt: '<channel source="volo" message_id="' + params.meta.message_id + '">' })
    await hook({ hook_event_name: 'Stop', prompt_id, last_assistant_message: 'live: ' + params.content })
    if (params.content === 'bye') { channel.kill(); process.exit(7) }
  })
}
`)
  chmodSync(join(stub, 'claude'), 0o755)
  const up = async (name, shown = 'agent:') => {
    const started = spawn(bin, ['up', 'claude', '--watch', '--name', name, '--machine', 'ci', '--cwd', work, '--no-open'],
      { env: { ...env, PATH: `${stub}:${process.env.PATH}` }, stdio: ['ignore', 'pipe', 'inherit'] })
    started.printed = printed(started)
    await new Promise((registered, reject) => {
      started.stdout.on('data', () => started.printed().includes(shown) && registered())
      started.on('exit', (code) => reject(new Error(`smoke test: "volo up" exited (${code}) before registering`)))
    })
    return started
  }
  worker = await up('echo')
  const reply = volo('send', 'echo@ci', 'hello')
  if (reply !== 'echo: hello') fail(`the worker answered ${JSON.stringify(reply)}, not "echo: hello"`)
  const second = await up('echo2')
  try {
    // A room waits only for agents that are online, and "agent:" is printed before the worker has connected.
    await online('echo2')
    volo('room', 'add', 'pair', 'echo', 'echo2')
    volo('room', 'turns', 'pair', '4')
    const room = spawnSync(bin, ['send', 'pair', 'hello'], { env, encoding: 'utf8', timeout: 60_000 })
    const posts = room.stdout.match(/^echo2?@ci:$/gm) ?? []
    if (room.status !== 0 || posts.length !== 4 || !room.stdout.includes('echo: [You joined room pair as echo@ci.') || !room.stderr.includes('paused after 4 turns')) {
      fail(`two echoing agents in a room did not take 4 turns and pause:\n${room.stdout}${room.stderr}`)
    }
    volo('room', 'rm', 'pair')
    if (!volo('send', 'echo@ci', 'alone').startsWith('echo: [You left room pair and work on your own again')) fail('an agent taken out of a room was not told so')
  } finally {
    second.kill('SIGINT')
    if (second.exitCode === null) await new Promise((stopped) => second.on('exit', stopped))
  }
  const refused = spawnSync(bin, ['up', 'claude --bg', '--cwd', work, '--no-open'], { env, encoding: 'utf8', timeout: 10_000 })
  if (refused.status !== 2 || !refused.stderr.includes('--bg is for an interactive session')) {
    fail('up did not refuse a harness option before going to the background')
  }

  const backgroundEnv = { ...env, PATH: `${stub}:${process.env.PATH}` }
  const detached = execFileSync(bin, ['up', 'claude', '--name', 'detached', '--machine', 'ci', '--cwd', work, '--no-open'],
    { env: backgroundEnv, encoding: 'utf8', timeout: 130_000 })
  const [, pid, log] = detached.match(/^In the background \(pid ([1-9]\d*)\), logging to (.+)\. "volo down detached@ci" stops it\.$/m) ?? []
  detachedPid = Number(pid)
  if (!detachedPid) fail('up did not go to the background with its pid, log and how to stop it')
  if (!/^  local:\s+http:\/\/.*\/a\//m.test(detached)) fail('detached startup did not print the new agent URL')
  if (volo('send', 'detached@ci', 'still running') !== 'echo: still running') fail('detached worker did not reply after its launcher exited')
  if (!/✓ \S+ done in/.test(readFileSync(log, 'utf8'))) fail('the detached worker did not log its turn to the printed log')
  if (volo('down', 'detached@ci') !== `detached@ci is offline; "volo up" in ${realpathSync(work)} brings it back.`) fail('down did not take the agent offline')
  if (existsSync(join(home, 'relay', 'workers', String(detachedPid)))) fail('the worker volo down stopped is still recorded')
  detachedPid = undefined

  // volo claude joins only a session in a terminal, so it gets one, as in yours: Python's pty runs it and ends with
  // its exit code. Everything it prints comes through the terminal.
  const session = spawn('python3', ['-c', 'import pty, sys; sys.exit(pty.spawn(sys.argv[1:]) >> 8)',
    bin, '--name', 'live', '--machine', 'ci', 'claude', '--model', 'haiku'], { cwd: work, env: backgroundEnv, stdio: ['ignore', 'pipe', 'inherit'] })
  const said = printed(session)
  const ended = new Promise((done) => session.on('exit', done))
  // What volo claude prints reaches this process only while it waits, so it is waited for, not checked once.
  await until(() => said().includes('in the chat at http://localhost:'), () => `volo claude did not say where its chat is:\n${said()}`)
  await online('live', said)
  if (volo('send', 'live@ci', 'hello') !== 'live: hello') fail('volo claude did not answer a message through the session')
  if (volo('send', 'live@ci', 'bye') !== 'live: bye') fail('volo claude did not answer the last message before the session ended')
  if (await ended !== 7) fail('volo claude did not end with the exit code of claude')
  if (!/^live@ci\s.*\bclosed\b/m.test(volo('ls'))) fail(`a session that ended is not shown closed:\n${volo('ls')}`)

  const servedPort = String(Number(port) + 1), data = join(scratch, 'served'), servedUrl = `http://localhost:${servedPort}`
  served = spawn(bin, ['serve', '--url', servedUrl, '--data', data, '--port', servedPort], { env, stdio: ['ignore', 'pipe', 'inherit'] })
  const servedSaid = printed(served)
  await until(() => servedSaid().includes('Server running'), () => `volo serve did not start:\n${servedSaid()}`)
  execFileSync(bin, ['login', '--host', servedUrl], { env: { ...env, VOLO_OWNER_TOKEN: ownerToken(data) }, encoding: 'utf8' })
  servedWorker = await up('served', `${servedUrl}/a/`)
  await online('served')
  const address = servedWorker.printed().match(new RegExp(`${servedUrl}/a/\\S+`))[0], key = { Authorization: `Bearer ${address.split('/').pop()}` }
  const sent = await fetch(address.slice(0, address.lastIndexOf('/')), { method: 'POST', headers: key, body: JSON.stringify({ text: 'hello' }) })
  let message = await sent.json()
  const { statusUrl } = message
  if (sent.status !== 202) fail(`a send to the served address answered ${sent.status}`)
  for (const deadline = Date.now() + 30_000; !['done', 'failed'].includes(message.status) && Date.now() < deadline;) {
    message = await (await fetch(`${statusUrl}?wait=10`, { headers: key })).json()
  }
  if (message.reply !== 'echo: hello') fail(`the agent behind volo serve --url answered ${JSON.stringify(message)}`)
  console.log(`smoke test passed: volo ${packed}`)
} finally {
  await stopDetached().catch(() => {})
  for (const p of [servedWorker, served, worker]) {
    p?.kill('SIGINT')
    if (p && p.exitCode === null) await new Promise((stopped) => p.on('exit', stopped))
  }
  server.kill('SIGINT')
  await exited
  rmSync(scratch, { recursive: true, force: true })
}
