// Checks a release where npm users get it, after it is out: the version installed from npm is driven by the smoke test.
// Usage: node scripts/release-test.mjs <version>
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const fail = (message) => { throw new Error(`release test: ${message}`) }
const version = process.argv[2] ?? fail('usage: release-test.mjs <version>')
const scratch = mkdtempSync(join(tmpdir(), 'volo-release-'))
const run = (file, args, options = {}) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options }).trim()

// npm can lag a release by minutes, so the install is tried for fifteen: it took eight to serve 0.47.4.
async function eventually(what, check) {
  let seen
  for (const deadline = Date.now() + 900_000; Date.now() < deadline; await sleep(10_000)) {
    try { if ((seen = await check()) === true) return } catch (e) { seen = e.message }
  }
  fail(`${what}: ${seen}`)
}
function smoke(bin) {
  const installed = run(bin, ['--version'])
  if (installed !== version) fail(`${bin} is ${installed}, not ${version}`)
  execFileSync(process.execPath, [fileURLToPath(new URL('smoke-test.mjs', import.meta.url)), '--volo', bin], { stdio: 'inherit' })
}

try {
  const prefix = join(scratch, 'npm')
  await eventually(`npm does not serve @metrue/volo@${version}`, () => {
    run('npm', ['install', '--global', '--silent', '--prefer-online', '--no-audit', '--no-fund', '--prefix', prefix, `@metrue/volo@${version}`])
    return true
  })
  smoke(join(prefix, 'bin', 'volo'))

  console.log(`release test: ${version} passed`)
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
