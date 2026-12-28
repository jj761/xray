import {
  buildOverview,
  buildTech,
  checkRobots,
  LIGHTHOUSE_QUEUE_TIMEOUT,
  lighthousePart,
  securitySection,
  siteOf,
  speedFromCapture,
  speedSection,
  snapshotFromCapture,
  snapshotFromHeaders,
  type BrowserOutcome,
  type CruxPart,
  type OverviewInput,
  type SecurityInput,
} from '@openhood/analyzers';
import type { RuleSet } from '@openhood/detect';
import type { Geo } from '@openhood/geo';
import {
  guardedFetch,
  SMALL_BODY_CAP,
  tlsInfo,
  type DnsRecordReader,
  type NetContext,
} from '@openhood/netguard';
import {
  FAIL_REASONS,
  SCREENSHOT_NAMES,
  screenshotPath,
  type CapturedDnsRecord,
  type FailReason,
  type ScanEvent,
  type ScanJob,
  type ScreenshotName,
  type TechSection,
} from '@openhood/shared';
import { toFailReason } from './failures.js';
import type { AwaitOutcome } from './lighthouse/await.js';
import type { RecordResult } from './record.js';

// One scan (PLAN.md section 7.1): A intake, then B quick checks and C the recording pass in
// parallel. Overview is sent as soon as B has it (page data marked pending) and again when C
// finishes. D, Lighthouse, starts when C is done and runs in its own worker; Overview and Tech
// go out while it runs, and Speed follows (IMPLEMENTATION_PLAN P1: the scan deadline covers
// everything except the wait for Lighthouse, which has its own limits).

/** The Speed section's sources besides the recording. */
export interface SpeedDeps {
  /** Lighthouse runs per scan (1 or 3, from the variance study). */
  runsPerScan: number;
  /** Queues a Lighthouse job for the URL and waits for it under its own limits. */
  lighthouse: (scanId: string, url: string, runs: number) => Promise<AwaitOutcome>;
  /** Real-user data from the Chrome UX Report. Never throws. */
  crux: (url: string, ctx: NetContext) => Promise<CruxPart>;
}

export interface ScanDeps {
  /** Sends an event to the scan's stream. */
  emit: (event: ScanEvent) => Promise<void>;
  /** A fresh network context for this scan: its own DNS answers, never shared. */
  makeContext: (denylist: ReadonlySet<string>) => NetContext;
  /** Operator denylist, read from Redis (the worker has no database). */
  denylist: () => Promise<ReadonlySet<string>>;
  deadlineMs: number;
  /** Stage C. Without it the browser does not run and Overview says so. */
  record?: (url: string, ctx: NetContext) => Promise<RecordResult>;
  /** Hands a screenshot to the API (through Redis; the worker has no object storage access). */
  storeScreenshot?: (scanId: string, name: ScreenshotName, image: Buffer) => Promise<void>;
  /** Technology detection. Without it no Tech section is sent. */
  tech?: { rules: RuleSet & { version: string; count: number }; dns: DnsRecordReader };
  /** Speed section. Without it no Speed section is sent. */
  speed?: SpeedDeps;
  /**
   * Security and privacy section: address lookups (CDN, network, location) and DNS for SPF and
   * DMARC. Without it no Security section is sent and Overview hosting stays unknown.
   */
  security?: { geo: Geo; dns: DnsRecordReader };
  now?: () => number;
  log?: { warn: (obj: object, msg: string) => void };
}

class DeadlineError extends Error {}

function withDeadline<T>(work: Promise<T>, ms: number, onExpire: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onExpire();
      reject(new DeadlineError('scan deadline reached'));
    }, ms);
  });
  return Promise.race([work, expiry]).finally(() => clearTimeout(timer));
}

/**
 * Runs one scan and reports through deps.emit. It never throws: every outcome, including a
 * crash, ends the scan with a `done` or `error` event so the API and the browser are never
 * left waiting.
 */
export async function runScan(job: ScanJob, deps: ScanDeps): Promise<void> {
  const now = deps.now ?? Date.now;
  const started = now();
  const denylist = await deps.denylist();
  const ctx = deps.makeContext(denylist);
  let terminal = false;
  const emit = async (event: ScanEvent) => {
    if (event.type === 'done' || event.type === 'error') {
      if (terminal) return;
      terminal = true;
    }
    await deps.emit(event);
  };

  try {
    const result = await withDeadline(pipeline(job, ctx, emit, deps), deps.deadlineMs, () => {
      // Stop any request still in flight so the scan's sockets are released.
      void ctx.destroy();
    });
    // Outside the scan deadline: Lighthouse has its own limits (see awaitLighthouse).
    if (result.ended) return;
    if (result.speed) await emit(await result.speed);
    await emit({ type: 'done', reportId: job.scanId, durationMs: now() - started });
  } catch (error) {
    if (error instanceof DeadlineError) {
      await emit({ type: 'error', reason: 'timeout' }).catch(() => undefined);
    } else {
      deps.log?.warn({ err: error, scanId: job.scanId }, 'scan crashed');
      await emit({ type: 'error', reason: 'internal_error' }).catch(() => undefined);
    }
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

type Emit = (event: ScanEvent) => Promise<void>;

/** What the quick checks found for the Security section. */
interface QuickSecurity {
  tls: SecurityInput['tls'];
  httpRedirect: SecurityInput['httpRedirect'];
}

type QuickResult =
  | { ok: true; input: Omit<OverviewInput, 'browser'>; security: QuickSecurity }
  | { ok: false; reason: FailReason };

/**
 * Stages A to C. `ended` when the scan already ended with an error; otherwise the Speed section
 * still to come, if any, after which the scan is done. The promise is wrapped in an object so
 * that returning it from this async function does not make the function wait for it.
 */
type PipelineResult = { ended: true } | { ended: false; speed: Promise<ScanEvent> | undefined };

async function pipeline(
  job: ScanJob,
  ctx: NetContext,
  emit: Emit,
  deps: ScanDeps,
): Promise<PipelineResult> {
  // A. Intake. The API already validated the URL; it is checked again here because the queue
  // is a trust boundary and the denylist may have changed while the scan waited.
  await emit({ type: 'status', stage: 'intake' });
  const parsed = ctx.parse(job.url);
  if (!parsed.ok) {
    await emit({
      type: 'error',
      reason: parsed.error === 'denylisted' ? 'denylisted' : 'unsafe_target',
    });
    return { ended: true };
  }
  const target = parsed.value;
  const robots = await checkRobotsTxt(target.url, ctx);
  if (robots === 'disallowed') {
    await emit({ type: 'error', reason: 'robots_disallowed' });
    return { ended: true };
  }

  // B and C in parallel. C is the only stage that loads the page in a browser, and it starts
  // only after robots.txt allowed the scan.
  await emit({ type: 'status', stage: 'quick' });
  let quickResult: QuickResult | undefined;
  let browserDone = false;
  const geo = deps.security?.geo;
  const quick = quickChecks(target.url, ctx, robots, deps.security !== undefined).then(
    async (q) => {
      quickResult = q;
      // Overview goes out now if the browser is still busy, so the redirect chain and headers
      // appear before the browser has finished.
      if (q.ok && !browserDone) {
        await emit({
          type: 'section',
          section: 'overview',
          status: 'ok',
          data: buildOverview({ ...q.input, ...(geo ? { geo } : {}) }),
        });
      }
    },
  );
  const recording = deps.record
    ? emit({ type: 'status', stage: 'recording' }).then(() =>
        recordStage(job, target.url, ctx, deps),
      )
    : Promise.resolve<BrowserOutcome>({ state: 'failed', reason: 'browser_not_run' });
  // DNS records for the Tech rules (mail and DNS providers) and for SPF and DMARC, read while
  // the page loads.
  const dnsReader = deps.tech?.dns ?? deps.security?.dns;
  const dnsRecords = dnsReader ? readDns(dnsReader, target.url) : Promise.resolve([]);
  const dmarcRecords = deps.security
    ? deps.security.dns.dmarc(siteOf(target.url) ?? new URL(target.url).hostname).catch(() => [])
    : Promise.resolve([]);
  const browser = await recording.finally(() => {
    browserDone = true;
  });
  await quick;

  const q = quickResult as QuickResult;
  let speed: Promise<ScanEvent> | undefined;
  if (!q.ok) {
    await emit({ type: 'section', section: 'overview', status: 'failed', reason: q.reason });
    if (deps.speed) {
      speed = Promise.resolve({
        type: 'section',
        section: 'speed',
        status: 'failed',
        reason: q.reason,
      });
    }
  } else {
    const overview = buildOverview({ ...q.input, browser, ...(geo ? { geo } : {}) });
    // Lighthouse starts now, before the sections below are built and sent.
    if (deps.speed)
      speed = startSpeed(job, browser, overview.blockedBySite !== null, ctx, emit, deps.speed);
    // Partial: the quick checks worked but the page data is missing (browser failed or the
    // site served a bot challenge). The reason is inside the section (page.missingReason).
    const status = overview.page.missingReason === null ? 'ok' : 'partial';
    await emit({ type: 'section', section: 'overview', status, data: overview });
    if (deps.tech) {
      const tech = techSection(
        q.input,
        browser,
        overview.blockedBySite !== null,
        await dnsRecords,
        deps.tech.rules,
      );
      await emit({
        type: 'section',
        section: 'tech',
        status: tech.basis === 'page' ? 'ok' : 'partial',
        data: tech,
      });
    }
    if (deps.security) {
      const blocked = overview.blockedBySite !== null;
      const records = await dnsRecords;
      const security = securitySection({
        finalUrl: q.input.fetch.finalUrl,
        headers: q.input.fetch.headers,
        tls: q.security.tls,
        httpRedirect: q.security.httpRedirect,
        dns: {
          txt: records.filter((r) => r.type === 'TXT').map((r) => r.value),
          dmarc: await dmarcRecords,
        },
        capture: browser.state === 'ok' && !blocked ? browser.capture : null,
        captureMissingReason: blocked
          ? 'The site blocks automated visitors, so the page was not recorded.'
          : browser.state === 'failed' && browser.reason === 'browser_not_run'
            ? 'The browser did not run.'
            : 'The page could not be loaded in the browser.',
        lookup: deps.security.geo.lookup,
      });
      await emit({
        type: 'section',
        section: 'security',
        status: security.cookies.count === null ? 'partial' : 'ok',
        data: security,
      });
    }
  }
  if (!q.ok && deps.tech) {
    await emit({ type: 'section', section: 'tech', status: 'failed', reason: q.reason });
  }
  if (!q.ok && deps.security) {
    await emit({ type: 'section', section: 'security', status: 'failed', reason: q.reason });
  }
  return { ended: false, speed };
}

const failReasonOf = (reason: string): FailReason =>
  (FAIL_REASONS as readonly string[]).includes(reason) ? (reason as FailReason) : 'internal_error';

/**
 * D. Queues Lighthouse and the real-user lookup for the recorded page and returns the Speed
 * section they will produce. A page the browser could not record, or a bot challenge, gets no
 * Lighthouse run: Speed fails with the same reason.
 */
function startSpeed(
  job: ScanJob,
  browser: BrowserOutcome,
  blocked: boolean,
  ctx: NetContext,
  emit: Emit,
  speed: SpeedDeps,
): Promise<ScanEvent> {
  if (browser.state !== 'ok' || blocked) {
    const reason = blocked
      ? 'blocked_by_site'
      : failReasonOf(browser.state === 'failed' ? browser.reason : '');
    return Promise.resolve({ type: 'section', section: 'speed', status: 'failed', reason });
  }
  const url = browser.capture.finalUrl;
  const parts = speedFromCapture(browser.capture);
  const crux = speed.crux(url, ctx);
  const lighthouse = emit({ type: 'status', stage: 'lighthouse' }).then(() =>
    speed.lighthouse(job.scanId, url, speed.runsPerScan),
  );
  return (
    Promise.all([lighthouse, crux])
      .then(([outcome, cruxPart]): ScanEvent => {
        const lh =
          outcome.kind === 'done'
            ? lighthousePart(outcome.runs, speed.runsPerScan)
            : lighthousePart(
                [],
                speed.runsPerScan,
                outcome.kind === 'queue_timeout'
                  ? LIGHTHOUSE_QUEUE_TIMEOUT
                  : outcome.kind === 'run_timeout'
                    ? 'Lighthouse did not finish in time.'
                    : 'Lighthouse failed on our side.',
              );
        const section = speedSection(parts, lh, cruxPart);
        return { type: 'section', section: 'speed', status: section.status, data: section.data };
      })
      // Never rejects: if the scan already ended on its deadline nobody awaits this promise.
      .catch((): ScanEvent => ({
        type: 'section',
        section: 'speed',
        status: 'failed',
        reason: 'internal_error',
      }))
  );
}

/**
 * robots.txt policy (docs/scanner-policy.md): refuse only when a group that names OpenhoodScanner
 * disallows this path. A "User-agent: *" disallow is reported, not obeyed.
 */
async function checkRobotsTxt(
  url: string,
  ctx: NetContext,
): Promise<OverviewInput['robots'] | 'disallowed'> {
  const pathWithQuery = new URL(url).pathname + new URL(url).search;
  const res = await guardedFetch(new URL('/robots.txt', url).href, ctx, {
    maxBodyBytes: SMALL_BODY_CAP,
  });
  if (!res.ok) return { checked: false, wildcardDisallowsPath: false };
  const { status } = res.value;
  if (status >= 200 && status < 300) {
    const verdict = checkRobots(res.value.body.toString('utf8'), pathWithQuery);
    if (!verdict.allowedForScanner) return 'disallowed';
    return { checked: true, wildcardDisallowsPath: verdict.wildcardDisallows };
  }
  // No robots.txt (or access denied to it): RFC 9309 treats this as no restrictions.
  if (status >= 400 && status < 500) return { checked: true, wildcardDisallowsPath: false };
  // A 5xx answer: we could not read the site's wishes.
  return { checked: false, wildcardDisallowsPath: false };
}

/** B. The page itself (redirect chain, headers, size) and its TLS details. */
async function quickChecks(
  url: string,
  ctx: NetContext,
  robots: OverviewInput['robots'],
  forSecurity: boolean,
): Promise<QuickResult> {
  const page = await guardedFetch(url, ctx);
  if (!page.ok) return { ok: false, reason: toFailReason(page.error) };
  const final = new URL(page.value.finalUrl);
  let tls: { alpn: string | null } | null = null;
  const security: QuickSecurity = { tls: null, httpRedirect: null };
  if (final.protocol === 'https:') {
    const [info, redirect] = await Promise.all([
      tlsInfo(final.hostname, final.port === '' ? 443 : Number(final.port), ctx),
      forSecurity ? httpRedirectOf(`http://${final.hostname}/`, ctx) : Promise.resolve(null),
    ]);
    if (info.ok) {
      tls = { alpn: info.value.alpn };
      security.tls = { ok: true, facts: info.value };
    } else {
      security.tls = { ok: false, reason: info.error.reason };
    }
    security.httpRedirect = redirect;
  }
  return {
    ok: true,
    input: {
      inputUrl: url,
      fetch: {
        finalUrl: page.value.finalUrl,
        status: page.value.status,
        headers: page.value.headers,
        documentBytes: page.value.body.length,
        truncated: page.value.truncated,
        chain: page.value.chain,
        bodySnippet: page.value.body.subarray(0, 16 * 1024).toString('utf8'),
      },
      tls,
      robots,
    },
    security,
  };
}

/**
 * What the http:// address of an HTTPS site does: redirect to HTTPS (possibly through more
 * http:// hops), answer without redirecting, or refuse the connection. A timeout or any other
 * failure is "not checked" (null), because it does not show the address is not served.
 */
export async function httpRedirectOf(
  httpUrl: string,
  ctx: NetContext,
): Promise<SecurityInput['httpRedirect']> {
  const res = await guardedFetch(httpUrl, ctx, { maxBodyBytes: SMALL_BODY_CAP });
  if (!res.ok) return res.error.reason === 'connect_error' ? 'not_served' : null;
  return new URL(res.value.finalUrl).protocol === 'https:' ? 'redirects' : 'no_redirect';
}

/** C. The recording pass, with its screenshots handed to the API. */
async function recordStage(
  job: ScanJob,
  url: string,
  ctx: NetContext,
  deps: ScanDeps,
): Promise<BrowserOutcome> {
  const result = await (deps.record as NonNullable<ScanDeps['record']>)(url, ctx);
  if (!result.ok) return { state: 'failed', reason: result.reason };

  const paths: Record<ScreenshotName, string | null> = { desktop: null, phone: null };
  let missingReason = result.screenshots.missingReason;
  for (const name of SCREENSHOT_NAMES) {
    const image = result.screenshots[name];
    if (image === null) continue;
    try {
      await deps.storeScreenshot?.(job.scanId, name, image);
      if (deps.storeScreenshot) paths[name] = screenshotPath(job.scanId, name);
      else missingReason ??= 'screenshot_not_stored';
    } catch (error) {
      deps.log?.warn({ err: error, scanId: job.scanId }, 'could not store a screenshot');
      missingReason ??= 'screenshot_not_stored';
    }
  }
  return {
    state: 'ok',
    capture: result.capture,
    screenshots: { desktop: paths.desktop, phone: paths.phone, missingReason },
  };
}

async function readDns(reader: DnsRecordReader, url: string): Promise<CapturedDnsRecord[]> {
  const host = new URL(url).hostname;
  const domain = siteOf(url) ?? host;
  return reader.read(host, domain).catch(() => []);
}

/**
 * Tech from the recorded page when there is one. When the browser failed, or the page it got
 * was a bot challenge (whose scripts belong to the challenge vendor, not the site), only the
 * quick check's headers and DNS are used, and the section says so.
 */
function techSection(
  quick: Omit<OverviewInput, 'browser'>,
  browser: BrowserOutcome,
  blocked: boolean,
  dns: CapturedDnsRecord[],
  rules: RuleSet & { version: string; count: number },
): TechSection {
  if (browser.state === 'ok' && !blocked) {
    return buildTech(snapshotFromCapture(browser.capture, dns), rules);
  }
  const headers: Record<string, string> = {};
  const setCookieNames: string[] = [];
  for (const [name, value] of Object.entries(quick.fetch.headers)) {
    if (value === undefined) continue;
    const lower = name.toLowerCase();
    const values = Array.isArray(value) ? value : [value];
    if (lower === 'set-cookie') {
      for (const v of values) {
        const n = v.split('=', 1)[0]?.trim();
        if (n) setCookieNames.push(n);
      }
    } else {
      headers[lower] = values.join(', ').slice(0, 300);
    }
  }
  const missingReason = blocked
    ? 'blocked_by_site'
    : browser.state === 'failed'
      ? browser.reason
      : 'browser_not_run';
  return buildTech(snapshotFromHeaders(quick.fetch.finalUrl, headers, setCookieNames, dns), rules, {
    kind: 'headers_only',
    missingReason,
  });
}
