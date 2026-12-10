import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluate, type SplitName } from './evaluate.js';
import { scoresTable } from './score.js';
import { BENCH_DIR } from './sites.js';

// pnpm bench:detect [-- --split dev|test]: scores the engine on one split (dev by default) and
// writes the scores, the table and the false positive and negative lists to
// results/detect/<date>/<split>.json and .md. Rules are tuned on dev only; test is scored at
// the end of M4 and at each later rules release (PLAN.md section 11.5).

const args = process.argv.slice(2);
const at = args.indexOf('--split');
const split = (at >= 0 ? args[at + 1] : 'dev') as SplitName;
if (split !== 'dev' && split !== 'test') throw new Error('--split must be dev or test');

const result = evaluate(split);
const day = new Date().toISOString().slice(0, 10);
const dir = join(BENCH_DIR, '..', '..', 'results', 'detect', day);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, `${split}.json`), `${JSON.stringify(result, null, 2)}\n`);

const s = result.scores;
const md = [
  `# Detection benchmark, ${split} split, ${day}`,
  '',
  `Rules ${result.rulesetVersion} (${result.ruleCount} technologies). ${result.scored.length} sites scored, ${result.excluded.length} left out.`,
  '',
  scoresTable(s),
  '',
  '## False positives',
  '',
  ...(s.falsePositives.length ? s.falsePositives.map((f) => `- ${f.site}: ${f.id}`) : ['None.']),
  '',
  '## False negatives',
  '',
  ...(s.falseNegatives.length ? s.falseNegatives.map((f) => `- ${f.site}: ${f.id}`) : ['None.']),
  '',
  '## Sites left out',
  '',
  ...(result.excluded.length ? result.excluded.map((e) => `- ${e.site}: ${e.reason}`) : ['None.']),
  '',
].join('\n');
writeFileSync(join(dir, `${split}.md`), md);

console.log(scoresTable(s));
console.log(
  `\n${result.scored.length} sites scored; ${s.falsePositives.length} FP, ${s.falseNegatives.length} FN; written to ${dir}`,
);
