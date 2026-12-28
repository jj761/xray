import { defineConfig } from 'vitest/config';

// Integration tests talk to a real Redis (database 1) and a real Postgres (openhood_test).
// Start them with `pnpm infra:up`. Files run one at a time because they share those stores.
export default defineConfig({
  test: {
    include: ['{packages,apps,tests}/**/*.integration.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
