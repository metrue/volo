// Builds the volo.science downloads from an npm tarball, laid out as their R2 keys: install.sh, releases/latest, and
// releases/v<version>/ with SHA256SUMS and, for each platform, the package installed with that platform's dependencies
// (volo-<platform>.tar.gz, holding a volo/ folder). Usage: node scripts/release-assets.mjs <npm tarball> <out dir> [current]
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const [tarball, out, only] = process.argv.slice(2)
if (!tarball || !out) throw new Error('usage: release-assets.mjs <npm tarball> <out dir> [current]')
const platforms = only === 'current' ? [`${process.platform}-${process.arch}`] : ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64']
const { version } = JSON.parse(execFileSync('tar', ['-xzOf', tarball, 'package/package.json'], { encoding: 'utf8' }))
const release = join(out, 'releases', `v${version}`)
mkdirSync(release, { recursive: true })

await Promise.all(platforms.map(async (platform) => {
  const [os, cpu] = platform.split('-'), prefix = mkdtempSync(join(tmpdir(), 'volo-asset-'))
  // Scripts would run for the build machine, not the target; the packages they belong to do not need them.
  await run('npm', ['install', '--global', '--silent', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund',
    '--prefix', prefix, `--os=${os}`, `--cpu=${cpu}`, ...(os === 'linux' ? ['--libc=glibc'] : []), resolve(tarball)])
  await run('tar', ['-czf', join(release, `volo-${platform}.tar.gz`), '-C', join(prefix, 'lib', 'node_modules', '@metrue'), 'volo'])
  rmSync(prefix, { recursive: true, force: true })
}))

writeFileSync(join(release, 'SHA256SUMS'), platforms.map((p) => `volo-${p}.tar.gz`)
  .map((f) => `${createHash('sha256').update(readFileSync(join(release, f))).digest('hex')}  ${f}\n`).join(''))
writeFileSync(join(out, 'releases', 'latest'), `${version}\n`)
copyFileSync(new URL('./install.sh', import.meta.url), join(out, 'install.sh'))
