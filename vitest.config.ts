import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{packages,apps,scripts,bench}/**/*.test.ts'],
    // Integration tests need Redis and Postgres; browser tests need Chromium (see their configs).
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/*.integration.test.ts',
      '**/*.browser.test.ts',
    ],
    coverage: {
      provider: 'v8',
      // PLAN.md section 16: at least 85% for netguard, detect, scoring, analyzers and geo.
      // Packages are added here as they get real code.
      include: ['packages/netguard/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/testing/**', '**/index.ts'],
      thresholds: { lines: 85, statements: 85, functions: 85, branches: 80 },
      reporter: ['text-summary', 'text'],
    },
  },
});
