// Turns a k6 CSV (k6 run --out csv=...) and, for the soak, the sampler's CSV into the figures
// PLAN.md section 13.3 asks for. Prints Markdown; every number comes from the two files.
//
//   pnpm exec tsx bench/load/analyze.ts <k6.csv> [samples.csv]
import { readFileSync } from 'node:fs';

interface Point {
  metric: string;
  t: number; // seconds
  value: number;
  tags: Record<string, string>;
}

function readCsv(path: string): Array<Record<string, string>> {
  const [head, ...rows] = readFileSync(path, 'utf8').trim().split('\n');
  const cols = (head ?? '').split(',');
  return rows.map((line) => {
    const cells = line.split(',');
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? '']));
  });
}

function points(path: string): Point[] {
  return readCsv(path).map((r) => ({
    metric: r.metric_name ?? '',
    t: Number(r.timestamp),
    value: Number(r.metric_value),
    tags: Object.fromEntries(
      (r.extra_tags ?? '')
        .split('&')
        .filter(Boolean)
        .map((kv) => kv.split('=') as [string, string]),
    ),
  }));
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))] as number;
}

const s = (ms: number) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} s` : 'none');

const [k6Path, samplesPath] = process.argv.slice(2);
if (!k6Path) throw new Error('usage: analyze.ts <k6.csv> [samples.csv]');
const all = points(k6Path);
// Loops, not spread arguments: a run can hold millions of points.
const minOf = (v: number[]) => v.reduce((a, b) => (b < a ? b : a), Infinity);
const maxOf = (v: number[]) => v.reduce((a, b) => (b > a ? b : a), -Infinity);
const start = minOf(all.map((p) => p.t));
const end = maxOf(all.map((p) => p.t));
const lines: string[] = [];
const out = (line = '') => lines.push(line);

// Client count over time, so each result can be placed at the concurrency it ran under.
const vus = all.filter((p) => p.metric === 'vus').sort((a, b) => a.t - b.t);
const vusAt = (t: number): number => {
  let v = vus[0]?.value ?? 0;
  for (const p of vus) {
    if (p.t > t) break;
    v = p.value;
  }
  return v;
};

const outcomes = all.filter((p) => p.metric === 'scan_outcomes');
const byOutcome = new Map<string, number>();
for (const o of outcomes)
  byOutcome.set(o.tags.outcome ?? '?', (byOutcome.get(o.tags.outcome ?? '?') ?? 0) + 1);

out(`Run length: ${Math.round(end - start)} s, ${outcomes.length} scan requests with an outcome.`);
out();
out('| Outcome | Count |');
out('| --- | --- |');
for (const [k, n] of [...byOutcome].sort((a, b) => b[1] - a[1])) out(`| ${k} | ${n} |`);
out();

const e2e = all.filter((p) => p.metric === 'scan_e2e_ms').map((p) => p.value);
const server = all.filter((p) => p.metric === 'scan_server_ms').map((p) => p.value);
if (e2e.length > 0) {
  out('| Duration | Count | p50 | p95 | max |');
  out('| --- | --- | --- | --- | --- |');
  out(
    `| End to end (client) | ${e2e.length} | ${s(percentile(e2e, 50))} | ${s(percentile(e2e, 95))} | ${s(maxOf(e2e))} |`,
  );
  out(
    `| Scan (server, done only) | ${server.length} | ${s(percentile(server, 50))} | ${s(percentile(server, 95))} | ${s(maxOf(server))} |`,
  );
  for (const stage of ['queued', 'intake', 'quick', 'recording', 'lighthouse', 'analyzing']) {
    const v = all.filter((p) => p.metric === `stage_${stage}_ms`).map((p) => p.value);
    if (v.length > 0)
      out(
        `| Stage ${stage} | ${v.length} | ${s(percentile(v, 50))} | ${s(percentile(v, 95))} | ${s(maxOf(v))} |`,
      );
  }
  out();
}

// Per concurrency level: what finished while that many clients were running.
if (e2e.length > 0 && vus.length > 0 && new Set(vus.map((v) => v.value)).size > 1) {
  // Time at each level: the sum of the intervals between k6's per-second client counts.
  const levels = new Map<number, number>();
  vus.forEach((p, i) => {
    const next = vus[i + 1]?.t ?? end;
    levels.set(p.value, (levels.get(p.value) ?? 0) + (next - p.t));
  });
  out(
    '| Clients | Time at level | Done | Failed | Refused | Done per minute | End to end p50 | p95 |',
  );
  out('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const [level, seconds] of [...levels].sort((a, b) => a[0] - b[0])) {
    if (seconds < 20) continue; // a step on the way up, not a level
    const inLevel = (p: Point) => vusAt(p.t) === level;
    const o = outcomes.filter(inLevel);
    const done = o.filter((p) => p.tags.outcome === 'done').length;
    const failed = o.filter((p) => (p.tags.outcome ?? '').startsWith('error:')).length;
    const refused = o.filter((p) => (p.tags.outcome ?? '').startsWith('refused:')).length;
    const d = all.filter((p) => p.metric === 'scan_e2e_ms' && inLevel(p)).map((p) => p.value);
    const minutes = seconds / 60;
    out(
      `| ${level} | ${Math.round(seconds)} s | ${done} | ${failed} | ${refused} | ${(done / minutes).toFixed(1)} | ${s(percentile(d, 50))} | ${s(percentile(d, 95))} |`,
    );
  }
  out();
  const first = outcomes
    .filter(
      (p) => p.tags.outcome !== 'done' && !['hang', 'crash', 'huge'].includes(p.tags.site ?? ''),
    )
    .sort((a, b) => a.t - b.t)[0];
  out(
    first
      ? `First failure or refusal on an ordinary site: ${first.tags.outcome} (${first.tags.site}) at ${Math.round(first.t - start)} s, with ${vusAt(first.t)} clients running.`
      : 'No failure or refusal on an ordinary site (light, heavy, slow, redirects).',
  );
  out();
}

const accepted = all.filter((p) => p.metric === 'burst_accepted').length;
if (accepted > 0 || all.some((p) => p.metric === 'queue_waiting')) {
  out(`Accepted (202): ${accepted}.`);
  out();
}
const queue = all.filter((p) => p.metric === 'queue_waiting').map((p) => p.value);
if (queue.length > 0) {
  out(`Queue length read from /metrics ${queue.length} times: max ${maxOf(queue)}.`);
  out();
}

if (samplesPath) {
  const rows = readCsv(samplesPath);
  const num = (r: Record<string, string>, c: string) => Number(r[c]);
  const t0 = Date.parse(rows[0]?.time ?? '');
  const window = (fromMin: number, toMin: number) =>
    rows.filter((r) => {
      const m = (Date.parse(r.time ?? '') - t0) / 60000;
      return m >= fromMin && m < toMin;
    });
  const last = (Date.parse(rows.at(-1)?.time ?? '') - t0) / 60000;
  const mean = (rs: typeof rows, c: string) =>
    rs.reduce((a, r) => a + num(r, c), 0) / Math.max(1, rs.length);
  const firstW = window(0, 5);
  const lastW = window(last - 5, last + 1);
  out(`${rows.length} samples over ${last.toFixed(1)} minutes.`);
  out();
  out('| Measure | Mean, first 5 min | Mean, last 5 min | Max |');
  out('| --- | --- | --- | --- |');
  for (const c of [
    'load-worker_mem_mib',
    'worker_node_rss_mib',
    'worker_chrome_processes',
    'load-lighthouse_mem_mib',
    'lighthouse_chrome_processes',
    'load-api_mem_mib',
    'redis_mem_mib',
    'postgres_mem_mib',
    'queue_waiting',
  ]) {
    out(
      `| ${c} | ${mean(firstW, c).toFixed(1)} | ${mean(lastW, c).toFixed(1)} | ${maxOf(rows.map((r) => num(r, c)))} |`,
    );
  }
  const orphans = rows.map((r) => num(r, 'orphans_total')).filter(Number.isFinite);
  out();
  out(
    `Watchdog orphan counter: ${orphans[0] ?? 'unread'} at the start, ${orphans.at(-1) ?? 'unread'} at the end.`,
  );
}

console.log(lines.join('\n'));
