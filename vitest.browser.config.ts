import { defineConfig } from 'vitest/config';

// Browser tests drive a real Chromium. They run inside the worker test image
// (pnpm test:browser:docker) or on a Linux CI runner, never as part of pnpm check.
export default defineConfig({
  test: {
    include: ['apps/worker/test/**/*.browser.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    fileParallelism: false,
    testTimeout: 90_000,
    hookTimeout: 60_000,
  },
});
