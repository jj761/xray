import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BENCH_DIR, readSites, splitSites, SPLIT_SEED } from './sites.js';

// pnpm bench:split writes split.json: a seeded 60/40 split of sites.csv into dev (rules are
// tuned only on these) and test (scored only at the end of M4 and at later rules releases).

const sites = readSites();
const { dev, test } = splitSites(
  sites.map((s) => s.id),
  SPLIT_SEED,
);
const out = join(BENCH_DIR, 'split.json');
writeFileSync(out, `${JSON.stringify({ seed: SPLIT_SEED, dev, test }, null, 2)}\n`);
console.log(`wrote ${out}: ${dev.length} dev, ${test.length} test`);
