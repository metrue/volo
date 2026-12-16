// Runs the live suite on the commit checked out here and records the result on that commit as the status "live", so a
// release can be held to it. It refuses a commit GitHub does not have, or a tree that differs from it.
// Usage: node scripts/live.mjs          run and record
//        node scripts/live.mjs <commit>  print what is recorded for a commit
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const fail = (message) => { console.error(`live: ${message}`); process.exit(1) }
const cli = fileURLToPath(new URL('..', import.meta.url))
const out = (command, ...args) => execFileSync(command, args, { cwd: cli, encoding: 'utf8' }).trim()
const repo = 'repos/metrue/volo'

const asked = process.argv[2]
if (asked) {
  const commit = out('git', 'rev-parse', asked)
  const recorded = out('gh', 'api', `${repo}/commits/${commit}/statuses`, '--jq', '[.[] | select(.context == "live")][0] | "\\(.state): \\(.description)"')
  console.log(`${commit.slice(0, 7)} ${recorded === 'null: null' ? 'has no live run recorded' : recorded}`)
  process.exit(recorded.startsWith('success') ? 0 : 1)
}

if (out('git', 'status', '--porcelain')) fail('the tree has changes; a run is recorded for a commit')
const commit = out('git', 'rev-parse', 'HEAD')
try { out('gh', 'api', `${repo}/commits/${commit}`, '--jq', '.sha') } catch { fail(`GitHub does not have ${commit.slice(0, 7)}; push it first`) }

const work = mkdtempSync(join(tmpdir(), 'volo-live-')), report = join(work, 'report.json')
const run = spawnSync('npm', ['run', 'test:live', '--', '--reporter=json', `--outputFile.json=${report}`], { cwd: cli, stdio: 'inherit' })
const { numPassedTests: passed, numFailedTests: failed, numPendingTests: skipped } = JSON.parse(readFileSync(report, 'utf8'))
rmSync(work, { recursive: true, force: true })
const passedAll = run.status === 0 && failed === 0 && passed > 0
const description = `${passed} passed, ${failed} failed, ${skipped} skipped`
out('gh', 'api', '-X', 'POST', `${repo}/statuses/${commit}`, '-f', `state=${passedAll ? 'success' : 'failure'}`, '-f', 'context=live', '-f', `description=${description}`)
console.log(`live: ${commit.slice(0, 7)} ${passedAll ? 'passed' : 'failed'}: ${description}`)
process.exit(passedAll ? 0 : 1)
