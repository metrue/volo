import { configDefaults, defineConfig } from 'vitest/config'

// Live tests make real model calls; they run only through vitest.live.config.ts.
export default defineConfig({ test: { exclude: [...configDefaults.exclude, 'test/live/**'] } })
