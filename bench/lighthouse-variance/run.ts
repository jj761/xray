import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { checkRobots } from '@openhood/analyzers';
import { createNetContext, guardedFetch, SMALL_BODY_CAP, SystemResolver } from '@openhood/netguard';
import {
  LIGHTHOUSE_MOBILE_UA,
  lighthouseChromePath,
  realLighthouseDeps,
} from '../../apps/worker/src/lighthouse/real.js';
import { runLighthouse } from '../../apps/worker/src/lighthouse/run.js';
import { RUNS_PER_SITE, type RunRecord } from './stats.js';

// The Lighthouse variance study (README.md here, PLAN.md section 9.2). Runs in the worker image
// with the Lighthouse worker's CPU set:
//
//   pnpm bench:lighthouse
//
// It goes round the sites 5 times, one run at a time, and never runs a site twice within a
// minute. Every run is appended to runs.jsonl as soon as it ends, so the study resumes where it
// stopped. Sites whose robots.txt disallows OpenhoodScanner are skipped and listed.

const ROOT = join(import.meta.dirname, '..', '..');
const SITES_FILE = join(import.meta.dirname, 'sites.txt');
const DATE = process.env.OPENHOOD_STUDY_DATE ?? new Date().toISOString().slice(0, 10);
const OUT = join(ROOT, 'results', 'lighthouse-variance', DATE);
const RUNS_FILE = join(OUT, 'runs.jsonl');
const MIN_GAP_MS = 60_000;
const PAUSE_MS = 2000;
const POLICY_URL = 'https://github.com/jj761/xray/blob/main/docs/scanner-policy.md';
const USER_AGENT_SUFFIX = `OpenhoodScanner/1.0 (+${POLICY_URL})`;

export function readStudySites(): Array<{ site: string; url: string }> {
  return readFileSync(SITES_FILE, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('https://'))
    .map((url) => ({ site: new URL(url).hostname.replace(/^www\./, ''), url }));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return null;
  }
}

function environment(chromePath: string) {
  let chrome = 'unknown';
  try {
    chrome = execFileSync(chromePath, ['--version'], { encoding: 'utf8' }).trim();
  } catch {
    // reported as unknown
  }
  const lighthouse = JSON.parse(
    readFileSync(
      join(ROOT, 'apps', 'worker', 'node_modules', 'lighthouse', 'package.json'),
      'utf8',
    ),
  ) as { version: string };
  return {
    date: DATE,
    cpusetEffective: readText('/sys/fs/cgroup/cpuset.cpus.effective'),
    cpusVisible: cpus().length,
    cpuModel: cpus()[0]?.model ?? 'unknown',
    memoryBytes: totalmem(),
    chrome,
    lighthouse: lighthouse.version,
    node: process.version,
    runsPerSite: RUNS_PER_SITE,
    minGapMs: MIN_GAP_MS,
  };
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const chromePath = lighthouseChromePath();
  const envFile = join(OUT, 'environment.json');
  if (!existsSync(envFile))
    writeFileSync(envFile, `${JSON.stringify(environment(chromePath), null, 2)}\n`);

  const done: RunRecord[] = existsSync(RUNS_FILE)
    ? readFileSync(RUNS_FILE, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as RunRecord)
    : [];
  const count = (site: string) => done.filter((r) => r.site === site).length;
  const resolver = new SystemResolver();
  const deps = realLighthouseDeps();
  const sites = readStudySites();

  // Robots first, once per site.
  const skipped: Record<string, string> = {};
  for (const s of sites) {
    const ctx = createNetContext({ resolver, denylist: new Set(), userAgent: USER_AGENT_SUFFIX });
    try {
      const robots = await guardedFetch(new URL('/robots.txt', s.url).href, ctx, {
        maxBodyBytes: SMALL_BODY_CAP,
      });
      if (robots.ok && robots.value.status >= 200 && robots.value.status < 300) {
        const path = new URL(s.url).pathname;
        if (!checkRobots(robots.value.body.toString('utf8'), path).allowedForScanner) {
          skipped[s.site] = 'robots_disallowed';
        }
      }
    } finally {
      await ctx.close();
    }
  }
  writeFileSync(join(OUT, 'skipped.json'), `${JSON.stringify(skipped, null, 2)}\n`);

  const lastRun = new Map<string, number>();
  for (let round = 1; round <= RUNS_PER_SITE; round++) {
    for (const s of sites) {
      if (skipped[s.site] || count(s.site) >= round) continue;
      const wait = (lastRun.get(s.site) ?? 0) + MIN_GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      const ctx = createNetContext({ resolver, denylist: new Set(), userAgent: USER_AGENT_SUFFIX });
      const startedAt = new Date().toISOString();
      lastRun.set(s.site, Date.now());
      const run = await runLighthouse(
        s.url,
        {
          ctx,
          chromePath,
          sandbox: true,
          mobileUserAgent: LIGHTHOUSE_MOBILE_UA,
          userAgentSuffix: USER_AGENT_SUFFIX,
        },
        deps,
      ).finally(() => ctx.close());
      const record: RunRecord = { site: s.site, url: s.url, round, startedAt, run };
      done.push(record);
      appendFileSync(RUNS_FILE, `${JSON.stringify(record)}\n`);
      console.log(
        `round ${round} ${s.site}: ${run.ok ? `score ${run.score}` : `${run.reason} ${run.detail}`} (${Math.round(run.durationMs / 1000)} s)`,
      );
      await sleep(PAUSE_MS);
    }
  }
  console.log(`done: ${done.length} runs in ${RUNS_FILE}`);
}

if (process.argv[1]?.endsWith('run.ts')) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
