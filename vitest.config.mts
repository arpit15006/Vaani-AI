import { defineConfig } from "vitest/config"
import { fileURLToPath } from "node:url"

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**", ".next/**"],
    // Many suites start their own in-memory MongoDB. More than a few at once starve each other
    // (hooks time out) on a laptop with many cores, while CI runners have 2 to 4: cap it everywhere.
    maxWorkers: 3,
    // Stopping an in-memory MongoDB on a busy machine can outlast the default 10 s teardown.
    hookTimeout: 60_000,
  },
})
