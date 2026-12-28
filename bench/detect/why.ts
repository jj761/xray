import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detect, loadRuleDir } from '@openhood/detect';
import type { Fixture } from './capture.js';
import { BENCH_DIR } from './sites.js';

// pnpm exec tsx bench/detect/why.ts <site> [id ...]: prints what the engine detects on one
// stored snapshot, with the evidence behind each detection, to check a disagreement with the
// labels. With ids, only those technologies are shown.

const [site, ...ids] = process.argv.slice(2).filter((a) => a !== '--');
if (!site) throw new Error('usage: why.ts <site> [id ...]');
const fixture = JSON.parse(
  readFileSync(join(BENCH_DIR, 'fixtures', `${site}.json`), 'utf8'),
) as Fixture;
if (!fixture.snapshot) throw new Error(`${site}: no snapshot (${fixture.status})`);
const rules = loadRuleDir(join(BENCH_DIR, '..', '..', 'packages', 'detect', 'rules'));
for (const d of detect(fixture.snapshot, rules)) {
  if (ids.length > 0 && !ids.includes(d.id)) continue;
  console.log(`${d.id} (${d.confidence})${d.version ? ` ${d.version}` : ''}`);
  for (const e of d.evidence) console.log(`  ${e.type}: ${e.detail}`);
}
