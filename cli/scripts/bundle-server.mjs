// Bundles server/ into dist/server: the worker as wrangler would deploy it and the Miniflare options its config implies
// (worker.json, for the local server).
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { unstable_readConfig } from 'wrangler'

// Absolute: wrangler resolves --outdir against the config's folder.
const config = fileURLToPath(new URL('../../server/wrangler.jsonc', import.meta.url))
const out = fileURLToPath(new URL('../dist/server', import.meta.url))
rmSync(out, { recursive: true, force: true })
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
execFileSync('wrangler', ['deploy', '--dry-run', '--config', config, '--outdir', out, '--define', `VOLO_VERSION:${JSON.stringify(version)}`],
  { stdio: 'inherit', env: { ...process.env, WRANGLER_LOG: 'warn' } })
for (const extra of ['README.md', 'index.js.map']) rmSync(`${out}/${extra}`, { force: true })

// Picked by hand: Miniflare refuses to convert some of the options wrangler would derive (modulesRules).
const c = unstable_readConfig({ config })
const sqlite = new Set(c.migrations.flatMap((m) => m.new_sqlite_classes ?? []))
writeFileSync(`${out}/worker.json`, `${JSON.stringify({
  name: c.name,
  compatibilityDate: c.compatibility_date,
  compatibilityFlags: c.compatibility_flags,
  durableObjects: Object.fromEntries(c.durable_objects.bindings.map((b) =>
    [b.name, { className: b.class_name, useSQLite: sqlite.has(b.class_name) }])),
}, null, 2)}\n`)
