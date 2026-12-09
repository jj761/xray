import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{packages,apps,scripts}/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/*.integration.test.ts'],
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
