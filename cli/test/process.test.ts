import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { runProcess } from '../src/process.js'

const node = (script: string, o: { stdin?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; killGraceMs?: number; signal?: AbortSignal } = {}) =>
  runProcess(process.execPath, ['-e', script], { cwd: tmpdir(), stdin: '', timeoutMs: 10_000, ...o })

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((res) => setTimeout(res, 50))
}
const readPid = async (file: string) => {
  await until(() => existsSync(file) && readFileSync(file, 'utf8') !== '')
  return Number(readFileSync(file, 'utf8'))
}
const waitDead = async (pid: number) => { await until(() => !alive(pid)); expect(alive(pid)).toBe(false) }
const newPidFile = () => join(mkdtempSync(join(tmpdir(), 'volo-run-')), 'pid')
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

test('passes stdin and captures stdout, stderr and exit code', async () => {
  const r = await node(
    `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{process.stdout.write('out:'+s);process.stderr.write('err');process.exit(3)})`,
    { stdin: 'hello' })
  expect(r).toEqual({ exitCode: 3, stdout: 'out:hello', stderr: 'err', timedOut: false })
})

test('hands each stdout line to onLine as it arrives, across chunk and UTF-8 boundaries, and the last line without a newline', async () => {
  const seen: Array<{ line: string; at: number }> = []
  const start = Date.now()
  // "é" is two bytes; the first chunk ends after its first byte. The second line arrives 300 ms later.
  const script = `const e=Buffer.from('é');process.stdout.write(Buffer.concat([Buffer.from('one\\nca'),e.subarray(0,1)]));` +
    `setTimeout(()=>{process.stdout.write(Buffer.concat([e.subarray(1),Buffer.from('fé\\n\\nlast')]))},300)`
  const r = await runProcess(process.execPath, ['-e', script], { cwd: tmpdir(), stdin: '', timeoutMs: 10_000,
    onLine: (line) => seen.push({ line, at: Date.now() - start }) })
  expect(seen.map((s) => s.line)).toEqual(['one', 'caéfé', 'last'])
  expect(seen[1].at - seen[0].at).toBeGreaterThanOrEqual(250)
  expect(r.stdout).toBe('one\ncaéfé\n\nlast')
})

test.concurrent('timeout kills the child AND a grandchild it spawned; timedOut is true', async () => {
  const pidFile = newPidFile()
  const grandchild = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(()=>{},1000)`
  const child = `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{stdio:'ignore'}); setInterval(()=>{},1000)`
  const r = await node(child, { timeoutMs: 3000 })
  expect(r.timedOut).toBe(true)
  const pid = await readPid(pidFile)
  await waitDead(pid)
})

test.concurrent('a SIGTERM-ignoring grandchild is killed even when the child exits promptly', async () => {
  const pidFile = newPidFile()
  const grandchild = `process.on('SIGTERM',()=>{});require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(()=>{},1000)`
  const child = `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{stdio:'ignore'}); setInterval(()=>{},1000)`
  const r = await node(child, { timeoutMs: 3000 })
  expect(r.timedOut).toBe(true)
  await waitDead(await readPid(pidFile))
})

test('invalid spawn arguments resolve with spawnError, do not reject', async () => {
  const r = await runProcess(process.execPath, ['a\u0000b'], { cwd: tmpdir(), stdin: '', timeoutMs: 1000 })
  expect(r.spawnError).toBeTruthy()
  expect(r.timedOut).toBe(false)
})

test('a child that ignores SIGTERM is killed with SIGKILL after the grace period', async () => {
  const r = await node(`process.on('SIGTERM',()=>{});setInterval(()=>{},1000)`, { timeoutMs: 300, killGraceMs: 300 })
  expect(r).toMatchObject({ timedOut: true, exitCode: null })
})

test('missing binary resolves with spawnError, does not reject', async () => {
  const r = await runProcess('/nonexistent/volo-bin', [], { cwd: tmpdir(), stdin: 'x', timeoutMs: 1000 })
  expect(r.spawnError).toMatch(/ENOENT/)
  expect(r.timedOut).toBe(false)
})

test('2 MB of output is capped at 1 MB and still resolves', async () => {
  const r = await node(`process.stdout.write('a'.repeat(2*1024*1024))`)
  expect(r.stdout.length).toBe(1024 * 1024)
  expect(r.exitCode).toBe(0)
})

test('invalid utf-8 output does not throw', async () => {
  const r = await node(`process.stdout.write(Buffer.from([0xff,0xfe,0x41]))`)
  expect(r.stdout).toBe('��A')
})

test('CLAUDECODE is not visible to the child, and process.env is untouched', async () => {
  process.env.CLAUDECODE = '1'
  process.env.CLAUDE_CODE_ENTRYPOINT = 'cli'
  try {
    const script = `process.stdout.write(String(process.env.CLAUDECODE)+String(process.env.CLAUDE_CODE_ENTRYPOINT)+process.env.KEEP)`
    expect((await node(script, { env: { ...process.env, KEEP: 'k' } })).stdout).toBe('undefinedundefinedk')
    expect((await node(script.replace('+process.env.KEEP', ''))).stdout).toBe('undefinedundefined')
    expect(process.env.CLAUDECODE).toBe('1')
  } finally {
    delete process.env.CLAUDECODE
    delete process.env.CLAUDE_CODE_ENTRYPOINT
  }
})

test('abort kills the child and its grandchild and resolves with aborted: true', async () => {
  const pidFile = newPidFile()
  const grandchild = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(()=>{},1000)`
  const child = `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{stdio:'ignore'}); setInterval(()=>{},1000)`
  const ac = new AbortController()
  const p = node(child, { signal: ac.signal, killGraceMs: 200 })
  const gpid = await readPid(pidFile)
  ac.abort()
  const r = await p
  expect(r).toMatchObject({ aborted: true, timedOut: false })
  await waitDead(gpid)
})

test('an already-aborted signal resolves aborted without leaving a process', async () => {
  const pidFile = newPidFile()
  const script = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(()=>{},1000)`
  const r = await node(script, { signal: AbortSignal.abort(), killGraceMs: 200 })
  expect(r.aborted).toBe(true)
  if (existsSync(pidFile) && readFileSync(pidFile, 'utf8')) await waitDead(Number(readFileSync(pidFile, 'utf8')))
})

const detachedGrandchildScript = (pidFile: string) => {
  const grandchild = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(()=>{},1000)`
  return `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{stdio:'ignore',detached:true}); setInterval(()=>{},1000)`
}
const reap = (pidFile: string) => {
  try { process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL') } catch { /* already gone or never started */ }
}

test('timeout also kills a grandchild that runs in its own process group', async () => {
  const pidFile = newPidFile()
  try {
    const r = await node(detachedGrandchildScript(pidFile), { timeoutMs: 2000, killGraceMs: 200 })
    expect(r.timedOut).toBe(true)
    await waitDead(await readPid(pidFile))
  } finally { reap(pidFile) }
})

test('abort also kills a grandchild that runs in its own process group', async () => {
  const pidFile = newPidFile()
  try {
    const ac = new AbortController()
    const p = node(detachedGrandchildScript(pidFile), { signal: ac.signal, killGraceMs: 200 })
    const gpid = await readPid(pidFile)
    ac.abort()
    expect((await p).aborted).toBe(true)
    await waitDead(gpid)
  } finally { reap(pidFile) }
})

test('a SIGTERM-ignoring grandchild in its own process group dies after the child is already gone', async () => {
  const pidFile = newPidFile()
  const grandchild = `process.on('SIGTERM',()=>{});require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(()=>{},1000)`
  const child = `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{stdio:'ignore',detached:true}); setInterval(()=>{},1000)`
  try {
    const r = await node(child, { timeoutMs: 2000, killGraceMs: 300 })
    expect(r.timedOut).toBe(true)
    await waitDead(await readPid(pidFile))
  } finally { reap(pidFile) }
})

test('no VOLO_ variable reaches the child', async () => {
  const script = `process.stdout.write(JSON.stringify(Object.keys(process.env).filter((k)=>k.startsWith('VOLO_')))+process.env.KEEP)`
  const r = await node(script, { env: { VOLO_OWNER_TOKEN: 'secret', VOLO_HOME: '/h', VOLO_X: 'x', KEEP: 'k' } })
  expect(r.stdout).toBe('[]k')
})
