import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkRobots, detectBlockedBySite, siteOf, snapshotFromCapture } from '@openhood/analyzers';
import { stripQuery, type SignalSnapshot } from '@openhood/detect';
import {
  createNetContext,
  guardedFetch,
  SMALL_BODY_CAP,
  SystemDnsRecordReader,
  SystemResolver,
} from '@openhood/netguard';
import { BrowserPool } from '../../apps/worker/src/browser/pool.js';
import { recordPage } from '../../apps/worker/src/record.js';
import { cleanFixture } from './clean.js';
import { PROBE_PATHS, PROBE_SELECTORS } from './probes.js';
import { BENCH_DIR, readSites } from './sites.js';

// pnpm bench:capture (PLAN.md section 11.5, step 2). Scans every benchmark site once with the
// real recording pass and the broad probe list, and stores the signal snapshot the engine
// reads, never the page HTML. It runs inside the worker image (Chrome with its sandbox):
//
//   pnpm bench:capture    capture the sites that have no snapshot yet
//
// Options (give the command to the compose service, as below): --retry captures again the
// sites whose capture failed on a timeout or connection error; --budget <ms> sets the
// recording budget (default 25000, the worker's); --force captures again whatever is named.
//
// To capture again, or only some sites, give the command to the same service:
//   docker compose -f infra/docker-compose.yml --profile bench run --rm --build
//     bench-capture pnpm exec tsx bench/detect/capture.ts --force amazon-in github
//
// Politeness (PLAN.md section 0.12): one site at a time, a pause between scans, robots.txt
// rules for OpenhoodScanner obeyed, and the scanner User-Agent on every request.

const FIXTURES = join(BENCH_DIR, 'fixtures');
/** The worker's default recording budget (RECORD_BUDGET_MS). */
const RECORD_BUDGET_MS = 25_000;
/** Failures worth one more try: slow pages and connections, not refusals or blocks. */
const RETRYABLE = new Set(['timeout', 'connect_error', 'unsafe_target', 'internal_error']);
const retryable = (file: string): boolean => {
  const f = JSON.parse(readFileSync(file, 'utf8')) as Fixture;
  return f.status === 'failed' && RETRYABLE.has(f.detail ?? '');
};
const PAUSE_MS = 3000;
const POLICY_URL = 'https://github.com/jj761/xray/blob/main/docs/scanner-policy.md';
const USER_AGENT_SUFFIX = `OpenhoodScanner/1.0 (+${POLICY_URL})`;

/** Identifies the probe list a snapshot was captured with; a changed list needs a new capture. */
export const PROBE_LIST_VERSION = createHash('sha256')
  .update(JSON.stringify([PROBE_PATHS, PROBE_SELECTORS]))
  .digest('hex')
  .slice(0, 12);

export type CaptureStatus =
  'ok' | 'empty_page' | 'blocked_by_site' | 'http_error' | 'robots_disallowed' | 'failed';

export interface Fixture {
  id: string;
  url: string;
  capturedAt: string;
  probeListVersion: string;
  /** Recording budget of this capture; absent means the default 25000. */
  budgetMs?: number;
  status: CaptureStatus;
  /** Failure reason, or the bot challenge vendor. */
  detail: string | null;
  finalUrl: string | null;
  documentStatus: number | null;
  snapshot: SignalSnapshot | null;
  /**
   * More evidence for labeling, which no rule type reads: link hrefs (stylesheets, preconnects,
   * fonts) with the query stripped, and cookie flags. Cookie values are never kept.
   */
  extra: {
    links: Array<{ rel: string; href: string }>;
    cookies: Array<{
      name: string;
      domain: string;
      httpOnly: boolean;
      secure: boolean;
      sameSite: string | null;
      session: boolean;
    }>;
  } | null;
}

async function captureOne(
  site: { id: string; url: string },
  pool: BrowserPool,
  dns: SystemDnsRecordReader,
  budgetMs: number,
): Promise<Fixture> {
  const base: Omit<
    Fixture,
    'status' | 'detail' | 'snapshot' | 'finalUrl' | 'documentStatus' | 'extra'
  > = {
    id: site.id,
    url: site.url,
    capturedAt: new Date().toISOString(),
    probeListVersion: PROBE_LIST_VERSION,
    ...(budgetMs !== RECORD_BUDGET_MS ? { budgetMs } : {}),
  };
  const empty = { finalUrl: null, documentStatus: null, snapshot: null, extra: null };
  const ctx = createNetContext({
    resolver: new SystemResolver(),
    userAgent: USER_AGENT_SUFFIX,
  });
  try {
    const robots = await guardedFetch(new URL('/robots.txt', site.url).href, ctx, {
      maxBodyBytes: SMALL_BODY_CAP,
    });
    if (robots.ok && robots.value.status >= 200 && robots.value.status < 300) {
      const path = new URL(site.url).pathname;
      if (!checkRobots(robots.value.body.toString('utf8'), path).allowedForScanner) {
        return { ...base, ...empty, status: 'robots_disallowed', detail: null };
      }
    }
    const host = new URL(site.url).hostname;
    const [result, records] = await Promise.all([
      recordPage(site.url, {
        pool,
        ctx,
        userAgentSuffix: USER_AGENT_SUFFIX,
        budgetMs,
        probe: { paths: PROBE_PATHS, selectors: PROBE_SELECTORS },
      }),
      dns.read(host, siteOf(site.url) ?? host).catch(() => []),
    ]);
    if (!result.ok) {
      return { ...base, ...empty, status: 'failed', detail: result.reason };
    }
    const { capture } = result;
    const blocked = detectBlockedBySite({
      status: capture.document.status,
      headers: capture.document.headers,
      cookieNames: capture.document.setCookieNames,
      text: capture.document.textSnippet,
    });
    return {
      ...base,
      status: blocked ? 'blocked_by_site' : 'ok',
      detail: blocked ? blocked.vendor : null,
      finalUrl: capture.finalUrl,
      documentStatus: capture.document.status,
      // A challenge page's signals belong to the challenge vendor, so none are kept.
      snapshot: blocked ? null : snapshotFromCapture(capture, records),
      extra: blocked
        ? null
        : {
            links: capture.dom.links.slice(0, 200).map((l) => ({
              rel: l.rel,
              href: stripQuery(l.href),
            })),
            cookies: capture.cookies.map((c) => ({
              name: c.name,
              domain: c.domain,
              httpOnly: c.httpOnly,
              secure: c.secure,
              sameSite: c.sameSite,
              session: c.expires === -1,
            })),
          },
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const force = args.includes('--force');
  const retry = args.includes('--retry');
  const budgetAt = args.indexOf('--budget');
  const budgetMs = budgetAt >= 0 ? Number(args[budgetAt + 1]) : RECORD_BUDGET_MS;
  const only = new Set(args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--budget'));
  const sites = readSites().filter((s) => only.size === 0 || only.has(s.id));
  mkdirSync(FIXTURES, { recursive: true });

  const pool = new BrowserPool({ sandbox: process.env.OPENHOOD_TEST_NO_SANDBOX !== '1' });
  const dns = new SystemDnsRecordReader();
  const counts: Record<string, number> = {};
  try {
    for (const [i, site] of sites.entries()) {
      const file = join(FIXTURES, `${site.id}.json`);
      if (existsSync(file) && !force && !(retry && retryable(file))) continue;
      const started = Date.now();
      const fixture = cleanFixture(await captureOne(site, pool, dns, budgetMs));
      writeFileSync(file, `${JSON.stringify(fixture, null, 2)}\n`);
      counts[fixture.status] = (counts[fixture.status] ?? 0) + 1;
      console.log(
        `[${i + 1}/${sites.length}] ${site.id}: ${fixture.status}${fixture.detail ? ` (${fixture.detail})` : ''} ${Date.now() - started} ms`,
      );
      await new Promise((r) => setTimeout(r, PAUSE_MS));
    }
  } finally {
    await pool.close();
  }
  console.log('done', counts);
}

await main();
