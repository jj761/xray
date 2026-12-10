import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rulesJsonSchemaText } from './json-schema.js';

// pnpm rules:schema writes docs/rules-schema.json from the zod schema.
const out = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'docs',
  'rules-schema.json',
);
writeFileSync(out, rulesJsonSchemaText());
console.log(`wrote ${out}`);
