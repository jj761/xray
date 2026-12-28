// Samples the load-test containers every 10 s while a scenario runs (PLAN.md section 13.3):
// container memory and CPU, the scan worker's Node RSS, the Chrome process counts, the queue
// length and the watchdog's orphan counter. Writes one CSV row per sample.
//
//   pnpm exec tsx bench/load/sample.ts <out.csv> [seconds]
//
// Stops after the given seconds, or on Ctrl+C.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const [outArg, seconds] = process.argv.slice(2);
if (!outArg) throw new Error('usage: sample.ts <out.csv> [seconds]');
const out: string = outArg;
const PROJECT = 'openhood-dev';
const SERVICES = ['load-worker', 'load-lighthouse', 'load-api', 'redis', 'postgres', 'farm'];

const docker = (args: string[]): string =>
  execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

const container = (service: string): string => `${PROJECT}-${service}-1`;

/** "1.23GiB / 3GiB" -> mebibytes used. */
function mib(usage: string): number {
  const m = /^([\d.]+)\s*([KMG]i?B|B)/.exec(usage);
  if (!m) return NaN;
  const n = Number(m[1]);
  const unit = m[2] ?? 'B';
  const factor = unit.startsWith('G')
    ? 1024
    : unit.startsWith('M')
      ? 1
      : unit.startsWith('K')
        ? 1 / 1024
        : 1 / 1048576;
  return Math.round(n * factor);
}

/** Processes inside a container: [rss in KiB, command name]. */
function processes(service: string): Array<[number, string]> {
  try {
    return docker(['exec', container(service), 'ps', '-eo', 'rss=,comm='])
      .split('\n')
      .map((line) => line.trim().split(/\s+/, 2))
      .map(([rss, comm]) => [Number(rss), comm ?? ''] as [number, string]);
  } catch {
    return [];
  }
}

/** Read from Redis directly: the queue's waiting list and the watchdog's counter. */
function redis(...args: string[]): number {
  try {
    return Number(docker(['exec', container('redis'), 'redis-cli', ...args]));
  } catch {
    return NaN;
  }
}

const columns = [
  'time',
  ...SERVICES.flatMap((s) => [`${s}_mem_mib`, `${s}_cpu_pct`]),
  'worker_node_rss_mib',
  'worker_chrome_processes',
  'lighthouse_chrome_processes',
  'queue_waiting',
  'orphans_total',
];
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, columns.join(',') + '\n');

async function sample(): Promise<void> {
  const stats = new Map<string, { mem: number; cpu: number }>();
  const names = SERVICES.map(container);
  const lines = docker([
    'stats',
    '--no-stream',
    '--format',
    '{{.Name}};{{.MemUsage}};{{.CPUPerc}}',
    ...names,
  ]);
  for (const line of lines.split('\n')) {
    const [name, mem, cpu] = line.split(';');
    if (name) stats.set(name, { mem: mib(mem ?? ''), cpu: Number((cpu ?? '').replace('%', '')) });
  }
  const worker = processes('load-worker');
  // Node names its process node-MainThread. The largest one is the worker itself; pnpm and tsx
  // run as small wrapper processes beside it.
  const nodeRss = Math.max(0, ...worker.filter(([, c]) => c.startsWith('node')).map(([r]) => r));
  const isChrome = (c: string) => c.startsWith('chrome') || c.startsWith('headless_shell');
  const row = [
    new Date().toISOString(),
    ...SERVICES.flatMap((s) => {
      const v = stats.get(container(s));
      return [v?.mem ?? '', v?.cpu ?? ''];
    }),
    Math.round(nodeRss / 1024),
    worker.filter(([, c]) => isChrome(c)).length,
    processes('load-lighthouse').filter(([, c]) => isChrome(c)).length,
    // The names of SCAN_QUEUE's waiting list and ORPHANS_KEY in packages/shared/src/queue.ts.
    redis('LLEN', 'bull:scans:wait'),
    redis('GET', 'metrics:worker_orphans_total') || 0,
  ];
  appendFileSync(out, row.join(',') + '\n');
}

const stopAt = seconds ? Date.now() + Number(seconds) * 1000 : Infinity;
let running = true;
process.on('SIGINT', () => {
  running = false;
});
while (running && Date.now() < stopAt) {
  const started = Date.now();
  await sample();
  await new Promise((r) => setTimeout(r, Math.max(0, 10_000 - (Date.now() - started))));
}
