import { spawnSync } from 'node:child_process'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fetchTrusting } from '../servers/client.js'
import { workerRecords } from '../servers/local.js'
import { downloads, UsageError, type Io } from './command.js'

const pkg = () => fileURLToPath(new URL('../..', import.meta.url))

// install.sh puts each version in <dir>/versions/<version>/; "npm install -g" puts it in <npm root -g>/@metrue/volo.
export type Installation = { by: 'install.sh'; dir: string } | { by: 'npm' }
export function installation(io: Io): Installation | undefined {
  const versions = dirname(pkg())
  if (basename(versions) === 'versions') return { by: 'install.sh', dir: dirname(versions) }
  const npmRoot = spawnSync('npm', ['root', '--global'], { encoding: 'utf8', env: io.env }).stdout?.trim()
  if (npmRoot && resolve(pkg()) === join(npmRoot, '@metrue', 'volo')) return { by: 'npm' }
}

// update runs the newest install.sh against install.sh's <dir>, or has npm install the latest release.
export async function update(argv: string[], io: Io): Promise<number> {
  if (argv.length) throw new UsageError('update takes no arguments')
  const installed = installation(io)
  if (installed?.by === 'npm') {
    const status = spawnSync('npm', ['install', '--global', '@metrue/volo@latest'], { stdio: 'inherit', env: io.env }).status ?? 1
    // install.sh does this itself: the workers started before the update are started again with the version installed.
    if (!status && workerRecords().length) spawnSync(process.execPath, [join(pkg(), 'dist', 'cli.js'), 'doctor', '--fix'], { stdio: 'inherit', env: io.env })
    return status
  }
  if (!installed) {
    io.stderr('This volo was not installed by install.sh or "npm install -g"; update it the way it was installed.\n')
    return 1
  }
  const url = `${downloads(io)}/install.sh`
  const res = await fetchTrusting(url)
  if (!res.ok) { io.stderr(`Could not download ${url} (${res.status}).\n`); return 1 }
  return spawnSync('sh', ['-s'], { input: await res.text(), stdio: ['pipe', 'inherit', 'inherit'],
    env: { ...io.env, VOLO_INSTALL_DIR: installed.dir } }).status ?? 1
}
