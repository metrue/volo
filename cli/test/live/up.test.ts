import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { getAdapter } from '../../src/adapters/index.js'
import { onPath } from '../../src/commands/command.js'
import type { Harness } from '../../src/protocol/types.js'
import { agents, scratch } from './shared.js'

// Each harness as an agent through volo up: the built CLI, its local server, and a real turn for a message sent to it.
const TEST_MS = 5 * 60_000
const live = scratch('up', TEST_MS), { root, env, volo, start, stop } = live
const { up, cut, running } = agents(live, 'claude --model haiku')
const COMMANDS: Record<Harness, string> = { claude: 'claude --model haiku', codex: 'codex', pi: `pi --session-dir ${join(root, 'pi')}`,
  cursor: 'cursor-agent' }

beforeAll(start, 60_000)
afterAll(() => {
  for (const child of running) cut(child)
  stop()
})

describe.each(Object.keys(COMMANDS) as Harness[])('%s', (h) => {
  test.skipIf(!onPath(getAdapter(h).command, env.PATH))(`volo up '${COMMANDS[h]}' answers a message sent to it`, async () => {
    await up(h, COMMANDS[h])
    const r = await volo('send', `${h}@live`, 'Reply with just the word: pong')
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout.toLowerCase()).toContain('pong')
  }, TEST_MS)
})
