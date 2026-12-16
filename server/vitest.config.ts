import { generateKeyPairSync } from 'node:crypto'
import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

// Worker env vars so tests can shorten the limits.ts defaults. This server runs as a single-owner one; a server built on
// it, as volo cloud is, runs these same tests against its own entry point with project().
const shared = { MAX_WAIT_S: '1' }
// A key made for each run, in the form Apple gives one.
const apple = {
  APNS_KEY: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  APNS_KEY_ID: 'KEYID12345', APNS_TEAM_ID: 'TEAMID1234', APNS_TOPIC: 'science.volo.Test', APNS_API: 'https://apple.test',
}
export const project = (name: string, include: string[], bindings: Record<string, string>, configPath = './wrangler.jsonc') => ({
  plugins: [cloudflareTest({ wrangler: { configPath }, miniflare: { bindings: { ...shared, ...bindings } } })],
  // A project's first test also waits for the Worker to start, which takes seconds on a busy machine.
  test: { name, include, testTimeout: 30_000 },
})

export default defineConfig({
  test: {
    projects: [
      project('single-owner', ['test/*.test.ts'], { OWNER_TOKEN: 'owner-secret' }),
      // Alone, so the agents of other tests are not in what it records.
      project('fixtures', ['test/fixtures/*.test.ts'], { OWNER_TOKEN: 'owner-secret' }),
      project('push', ['test/push/*.test.ts'], { OWNER_TOKEN: 'owner-secret', ...apple }),
      project('local', ['test/local/*.test.ts'], { OWNER_TOKEN: 'owner-secret', LOCAL: '1' }),
    ],
  },
})
