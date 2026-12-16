import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// Only packages/netguard may open outbound connections (PLAN.md section 6).
// Everything else must go through it, so these modules and global fetch are banned elsewhere.
const bannedModules = [
  'http',
  'https',
  'net',
  'tls',
  'node:http',
  'node:https',
  'node:net',
  'node:tls',
];

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      'results/**',
      // Local tool folders (dot folders) hold no source.
      '**/.*/**',
      // The vendored design kit the landing page loads (MIT, see its LICENSE).
      'apps/web/public/assets/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: bannedModules.map((name) => ({
            name,
            message: 'Outbound connections must go through packages/netguard.',
          })),
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'Use guardedFetch from packages/netguard.' },
      ],
      // The same global reached another way.
      'no-restricted-properties': [
        'error',
        ...['globalThis', 'global', 'window', 'self'].map((object) => ({
          object,
          property: 'fetch',
          message: 'Use guardedFetch from packages/netguard.',
        })),
      ],
    },
  },
  {
    // The web app runs in the browser and talks only to our own API.
    files: ['apps/web/**/*.ts', 'apps/web/**/*.tsx'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-properties': 'off' },
  },
  {
    // Test helpers start local servers (test origins and "victim" servers that must not be reached).
    files: [
      'packages/netguard/**/*.ts',
      '**/*.test.ts',
      'apps/worker/test/**/*.ts',
      'scripts/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': 'off',
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
    },
  },
  {
    // The farm's njs and page scripts run in nginx and in the scanned browser.
    files: ['bench/load/farm/**/*.js'],
    languageOptions: { globals: { setTimeout: 'readonly', document: 'readonly' } },
  },
  {
    // k6 scenarios run inside k6, which provides these globals.
    files: ['bench/load/*.js'],
    languageOptions: {
      globals: { __ENV: 'readonly', __ITER: 'readonly', __VU: 'readonly' },
    },
  },
);
