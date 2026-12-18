import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../cursor-listen')

function collect(stream: NodeJS.ReadableStream) {
  let text = ''
  stream.on('data', (chunk: Buffer) => { text += chunk.toString('utf8') })
  return { get text() { return text } }
}

async function waitFor(read: () => string, marker: string) {
  const started = Date.now()
  while (!read().includes(marker)) {
    if (Date.now() - started > 5000) throw new Error(`timed out waiting for ${marker}: ${read()}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return read()
}

describe('cursor listen', () => {
  test('each session has its own endpoint and the stop hook submits that session\'s text', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volo-cursor-listen-'))
    const env: NodeJS.ProcessEnv = { ...process.env, VOLO_CURSOR_LISTEN_DIR: dir }
    delete env.CURSOR_CONVERSATION_ID
    const start = () => spawn(process.execPath, [path.join(root, 'listen.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    const first = start()
    const second = start()
    const firstOut = collect(first.stdout!)
    const secondOut = collect(second.stdout!)
    try {
      await waitFor(() => firstOut.text, 'listening ')
      await waitFor(() => secondOut.text, 'listening ')
      const portOf = (text: string) => Number(text.match(/127\.0\.0\.1:(\d+)\//)?.[1])
      const firstPort = portOf(firstOut.text)
      const secondPort = portOf(secondOut.text)
      expect(firstPort).not.toBe(secondPort)
      const token = fs.readFileSync(path.join(dir, 'token'), 'utf8').trim()
      const posted = await fetch(`http://127.0.0.1:${firstPort}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'only the first session' }),
      })
      expect(posted.status).toBe(200)
      expect((await posted.json() as { status: string }).status).toBe('accepted')
      const arrived = await waitFor(() => firstOut.text, 'CURSOR_INBOX')
      expect(arrived.includes('only the first session')).toBe(false)
      const hook = spawn(path.join(root, 'hooks/stop.sh'), { env, stdio: ['pipe', 'pipe', 'pipe'] })
      let hookOut = ''
      hook.stdout!.on('data', (chunk: Buffer) => { hookOut += chunk.toString('utf8') })
      hook.stdin!.end(JSON.stringify({ hook_event_name: 'stop', status: 'completed', conversation_id: 'conv-a' }))
      expect(await new Promise((resolve) => hook.on('close', resolve))).toBe(0)
      expect(JSON.parse(hookOut)).toEqual({ followup_message: 'only the first session' })
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(secondOut.text.includes('only the first session')).toBe(false)
    } finally {
      first.kill('SIGTERM')
      second.kill('SIGTERM')
    }
  })
})
