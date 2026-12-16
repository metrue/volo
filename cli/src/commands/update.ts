import { spawnSync } from 'node:child_process'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fetchTrusting } from '../servers/client.js'
import { workerRecords } from '../servers/local.js'
import { downloads, UsageError, type Io } from './command.js'

// install.sh puts each version in <dir>/versions/<version>/; update runs the newest install.sh against that <dir>.
// "npm install -g" puts it in <npm root -g>/@metrue/volo; update has npm install the latest release there.
export async function update(argv: string[], io: Io): Promise<number> {
  if (argv.length) throw new UsageError('update takes no arguments')
  const pkg = fileURLToPath(new URL('../..', import.meta.url)), versions = dirname(pkg)
  if (basename(versions) !== 'versions') {
    const npmRoot = spawnSync('npm', ['root', '--global'], { encoding: 'utf8', env: io.env }).stdout?.trim()
    if (npmRoot && resolve(pkg) === join(npmRoot, '@metrue', 'volo')) {
      const installed = spawnSync('npm', ['install', '--global', '@metrue/volo@latest'], { stdio: 'inherit', env: io.env }).status ?? 1
      // install.sh does this itself: the workers started before the update are started again with the version installed.
      if (!installed && workerRecords().length) spawnSync(process.execPath, [join(pkg, 'dist', 'cli.js'), 'doctor', '--fix'], { stdio: 'inherit', env: io.env })
      return installed
    }
    io.stderr('This volo was not installed by install.sh or "npm install -g"; update it the way it was installed.\n')
    return 1
  }
  const url = `${downloads(io)}/install.sh`
  const res = await fetchTrusting(url)
  if (!res.ok) { io.stderr(`Could not download ${url} (${res.status}).\n`); return 1 }
  return spawnSync('sh', ['-s'], { input: await res.text(), stdio: ['pipe', 'inherit', 'inherit'],
    env: { ...io.env, VOLO_INSTALL_DIR: dirname(versions) } }).status ?? 1
}
