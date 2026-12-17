import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, test } from 'vitest'

const cli = realpathSync(fileURLToPath(new URL('..', import.meta.url))), check = join(cli, 'bin', 'check.cjs')
const scratch = mkdtempSync(join(tmpdir(), 'volo-launcher-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

// volo as an install leaves it: npm's relative link, behind an absolute one like install.sh's.
const volo = join(scratch, 'volo'), standin = join(scratch, 'standin')
symlinkSync(join(cli, 'bin', 'volo'), join(scratch, 'absolute'))
symlinkSync('absolute', volo)
mkdirSync(standin)
writeFileSync(join(standin, 'node'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 })

test('with no node on the PATH, volo says what it needs', () => {
  expect(spawnSync(volo, ['ls'], { env: { PATH: scratch }, encoding: 'utf8' })).toMatchObject({ status: 127, stdout: '',
    stderr: 'volo needs Node 22 or later, and there is no node on your PATH: https://nodejs.org\n' })
})

test('volo starts its own CLI with the node on the PATH, the check first, whatever links lead to it', () => {
  const started = spawnSync(volo, ['send', 'api', 'two words'], { env: { PATH: [standin, process.env.PATH].join(delimiter) }, encoding: 'utf8' })
  expect(started.stdout.split('\n')).toEqual(['--require', check, join(cli, 'dist', 'cli.js'), 'send', 'api', 'two words', ''])
})

test('the check stops a Node older than 22 with what volo needs, and lets 22 through', () => {
  const on = (version: string) => spawnSync(process.execPath,
    ['-e', `Object.defineProperty(process, 'version', { value: '${version}' }); require(${JSON.stringify(check)})`], { encoding: 'utf8' })
  expect(on('v20.11.1')).toMatchObject({ status: 1, stderr: `volo needs Node 22 or later; this is Node v20.11.1 (${process.execPath}).\n` })
  expect(on('v9.11.2').status).toBe(1)
  expect(on('v22.0.0')).toMatchObject({ status: 0, stderr: '' })
})
