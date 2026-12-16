import { configDefaults, defineConfig } from 'vitest/config'

// Live tests make real model calls; they run only through vitest.live.config.ts.
// These tests start real processes, which take seconds on a busy machine: vitest's 5 s is too little for them.
export default defineConfig({ test: { exclude: [...configDefaults.exclude, 'test/live/**'], testTimeout: 30_000 } })
