import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Fixture } from './capture.js';
import { cleanFixture } from './clean.js';
import { FIXTURES_DIR } from './evaluate.js';

// pnpm exec tsx bench/detect/reclean.ts: applies the current cleaning (clean.ts) to every
// stored fixture, for fixtures captured before a cleaning rule was added.

let changed = 0;
for (const file of readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.json'))) {
  const path = join(FIXTURES_DIR, file);
  const before = readFileSync(path, 'utf8');
  const after = `${JSON.stringify(cleanFixture(JSON.parse(before) as Fixture), null, 2)}\n`;
  if (after !== before) {
    writeFileSync(path, after);
    changed += 1;
  }
}
console.log(`cleaned ${changed} fixtures`);
