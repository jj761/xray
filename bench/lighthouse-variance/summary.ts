import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readStudySites } from './run.js';
import {
  RANGE_LIMIT,
  summarize,
  UNSTABLE_SHARE_LIMIT,
  type RunRecord,
  type Spread,
  type StudySummary,
} from './stats.js';

// pnpm bench:lighthouse:summary [date]: the study's tables and the decision, from runs.jsonl.

const BASE = join(import.meta.dirname, '..', '..', 'results', 'lighthouse-variance');

const fmt = (s: Spread | undefined, unit: 'score' | 'ms' | 'cls'): string => {
  if (!s) return 'n/a';
  const v = (n: number) =>
    unit === 'cls' ? n.toFixed(3) : unit === 'ms' ? (n / 1000).toFixed(1) : String(Math.round(n));
  return `${v(s.median)} (${v(s.min)} to ${v(s.max)}, IQR ${v(s.iqr)})`;
};

export function markdown(summary: StudySummary, env: Record<string, unknown>): string {
  const lines = [
    `Lighthouse ${String(env.lighthouse)}, ${String(env.chrome)}, CPU set ${String(env.cpusetEffective)} of ${String(env.cpuModel)}, ${Math.round(Number(env.memoryBytes) / 2 ** 30)} GB visible to the container. Times in seconds; each cell is median (min to max, IQR) over the finished runs.`,
    '',
    '| Site | Runs | Score | Score range | FCP | LCP | TBT | CLS | Speed Index |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const s of summary.sites) {
    const m = s.metrics;
    lines.push(
      `| ${s.site} | ${s.completed} | ${fmt(m.score, 'score')} | ${s.scoreRange ?? 'not counted'} | ${fmt(m.fcpMs, 'ms')} | ${fmt(m.lcpMs, 'ms')} | ${fmt(m.tbtMs, 'ms')} | ${fmt(m.cls, 'cls')} | ${fmt(m.speedIndexMs, 'ms')} |`,
    );
  }
  const failed = summary.sites.filter((s) => s.failures.length > 0);
  if (failed.length > 0) {
    lines.push('', 'Failed runs:', '');
    for (const s of failed) lines.push(`- ${s.site}: ${[...new Set(s.failures)].join('; ')}`);
  }
  lines.push(
    '',
    `Sites counted (all 5 runs finished): ${summary.countedSites}. Score range above ${RANGE_LIMIT} points: ${summary.unstableSites.length} (${(summary.unstableShare * 100).toFixed(0)}%${summary.unstableSites.length > 0 ? `: ${summary.unstableSites.join(', ')}` : ''}). Limit: ${UNSTABLE_SHARE_LIMIT * 100}%.`,
    '',
    summary.runsPerScan === 3
      ? 'Decision: scans use 3 Lighthouse runs and report the median with the min to max range.'
      : `Decision: scans use 1 Lighthouse run. Typical spread between runs (median of the per site score ranges): ${summary.typicalRange} points.`,
  );
  return `${lines.join('\n')}\n`;
}

function main(): void {
  const date = process.argv[2] ?? readdirSync(BASE).sort().at(-1);
  if (!date) throw new Error('no study results yet');
  const dir = join(BASE, date);
  const records = readFileSync(join(dir, 'runs.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as RunRecord);
  const env = JSON.parse(readFileSync(join(dir, 'environment.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  const summary = summarize(records, readStudySites());
  writeFileSync(join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  writeFileSync(join(dir, 'summary.md'), markdown(summary, env));
  console.log(markdown(summary, env));
}

main();
