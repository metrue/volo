// Serves release-assets.mjs output (built for this platform) as volo.science does, a file for each key, installs it with
// `curl .../install.sh | sh`, smoke-tests the install, checks that a bad checksum installs nothing, updates twice, and uninstalls.
// Last, the install is made one from before bin/volo: it updates, and going back to it by hand still runs.
// Usage: node scripts/install-test.mjs <assets dir>
import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const fail = (message) => { throw new Error(`install test: ${message}`) }
// Asynchronous: the downloads are served from this process, which a blocked event loop would stop.
const run = (command, args, options) => new Promise((done) => {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options })
  let output = ''
  child.stdout.on('data', (d) => { output += d })
  child.stderr.on('data', (d) => { output += d })
  child.on('exit', (status) => done({ status, output }))
})

if (!process.argv[2]) fail('usage: install-test.mjs <assets dir>')
const assets = resolve(process.argv[2]), cli = fileURLToPath(new URL('..', import.meta.url))
const version = readFileSync(join(assets, 'releases', 'latest'), 'utf8').trim()
const platform = `${process.platform}-${process.arch}`, download = `volo-${platform}.tar.gz`
const files = new Map()
const server = createServer((req, res) => {
  const file = req.method === 'GET' ? files.get(new URL(req.url, 'http://localhost').pathname.slice(1)) : undefined
  file === undefined ? res.writeHead(404).end('Not found\n') : res.end(file)
})
await new Promise((listening) => server.listen(0, '127.0.0.1', listening))
const scratch = mkdtempSync(join(tmpdir(), 'volo-install-'))
try {
  const url = `http://127.0.0.1:${server.address().port}`
  for (const f of readdirSync(assets, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())) {
    files.set(relative(assets, join(f.parentPath, f.name)), readFileSync(join(f.parentPath, f.name)))
  }
  const release = join(assets, 'releases', `v${version}`), tarball = readFileSync(join(release, download))
  for (const next of ['99.0.0', '99.0.1', '99.0.2']) {
    files.set(`releases/v${next}/${download}`, tarball)
    files.set(`releases/v${next}/SHA256SUMS`, readFileSync(join(release, 'SHA256SUMS')))
  }
  files.set(`releases/v0.0.0-bad/${download}`, 'not the release')
  files.set('releases/v0.0.0-bad/SHA256SUMS', `${'0'.repeat(64)}  ${download}\n`)

  const home = join(scratch, 'home'), dir = join(home, '.local', 'share', 'volo'), bin = join(home, '.local', 'bin', 'volo')
  const env = { ...process.env, HOME: home, VOLO_DOWNLOAD_URL: url }
  delete env.XDG_DATA_HOME
  const install = (extra = {}) => run('sh', ['-c', 'curl -fsSL "$VOLO_DOWNLOAD_URL/install.sh" | sh'], { env: { ...env, ...extra } })
  const current = () => readlinkSync(join(dir, 'current'))
  const installed = () => readdirSync(join(dir, 'versions')).sort().join()

  const first = await install()
  if (first.status !== 0 || !existsSync(bin)) fail(`install.sh failed:\n${first.output}`)
  if (current() !== `versions/${version}`) fail(`current is ${current()}`)
  const smoke = await run('node', [join(cli, 'scripts', 'smoke-test.mjs'), '--volo', bin])
  if (smoke.status !== 0) fail(`the installed volo failed the smoke test:\n${smoke.output}`)

  const bad = await install({ VOLO_VERSION: '0.0.0-bad' })
  if (bad.status === 0 || !bad.output.includes('does not match its checksum')) fail(`a bad checksum installed:\n${bad.output}`)
  if (current() !== `versions/${version}` || installed() !== version) fail('a bad checksum changed the install')

  const update = async (next) => {
    files.set('releases/latest', next)
    const updated = await run(bin, ['update'], { env })
    if (updated.status !== 0) fail(`volo update to ${next} failed:\n${updated.output}`)
  }
  for (const next of ['99.0.0', '99.0.1']) await update(next)
  if (current() !== 'versions/99.0.1' || installed() !== '99.0.0,99.0.1') fail(`after updates: ${current()}, ${installed()}`)

  // An install from before bin/volo: its version has none, and the command is a link to the CLI itself.
  rmSync(join(dir, 'versions', '99.0.1', 'bin'), { recursive: true })
  rmSync(bin)
  symlinkSync(join(dir, 'current', 'dist', 'cli.js'), bin)
  await update('99.0.2')
  if (!readlinkSync(bin).endsWith(join('current', 'bin', 'volo'))) fail(`the command links to ${readlinkSync(bin)}, not to bin/volo`)
  rmSync(join(dir, 'current'))
  symlinkSync('versions/99.0.1', join(dir, 'current'))
  const back = await run(bin, ['--version'], { env })
  if (back.output.trim() !== version) fail(`gone back by hand to the version before bin/volo, volo --version said:\n${back.output}`)

  mkdirSync(join(home, '.volo', 'logs'), { recursive: true })
  writeFileSync(join(home, '.volo', 'logs', 'a-b.log'), '')
  const gone = await run(bin, ['uninstall', '--yes'], { env })
  if (gone.status !== 0) fail(`volo uninstall failed:\n${gone.output}`)
  const left = [dir, bin, join(home, '.volo')].filter((p) => { try { lstatSync(p); return true } catch { return false } })
  if (left.length) fail(`volo uninstall left ${left.join(', ')}:\n${gone.output}`)
  console.log(`install test passed: volo ${version} for ${platform}, a bad checksum refused, updated twice, from before bin/volo, and uninstalled`)
} finally {
  server.close()
  server.closeAllConnections()
  rmSync(scratch, { recursive: true, force: true })
}
