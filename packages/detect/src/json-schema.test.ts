import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rulesJsonSchemaText } from './json-schema.js';

describe('docs/rules-schema.json', () => {
  it('matches the zod schema (run pnpm rules:schema after changing it)', () => {
    const committed = readFileSync(
      new URL('../../../docs/rules-schema.json', import.meta.url),
      'utf8',
    );
    expect(committed).toBe(rulesJsonSchemaText());
  });
});
