import { buildOverview, checkRobots } from '@xray/analyzers';
import { guardedFetch, SMALL_BODY_CAP, tlsInfo, type NetContext } from '@xray/netguard';
import type { ScanEvent, ScanJob } from '@xray/shared';
import { toFailReason } from './failures.js';

// One scan, stages A and B (PLAN.md section 7.1). Browser stages join in M3 and M5.

export interface ScanDeps {
  /** Sends an event to the scan's stream. */
  emit: (event: ScanEvent) => Promise<void>;
  /** A fresh network context for this scan: its own DNS answers, never shared. */
  makeContext: (denylist: ReadonlySet<string>) => NetContext;
  /** Operator denylist, read from Redis (the worker has no database). */
  denylist: () => Promise<ReadonlySet<string>>;
  deadlineMs: number;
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
    await withDeadline(pipeline(job, ctx, emit, started, now), deps.deadlineMs, () => {
      // Stop any request still in flight so the scan's sockets are released.
      void ctx.destroy();
    });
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

async function pipeline(
  job: ScanJob,
  ctx: NetContext,
  emit: (event: ScanEvent) => Promise<void>,
  started: number,
  now: () => number,
): Promise<void> {
  // A. Intake. The API already validated the URL; it is checked again here because the queue
  // is a trust boundary and the denylist may have changed while the scan waited.
  await emit({ type: 'status', stage: 'intake' });
  const parsed = ctx.parse(job.url);
  if (!parsed.ok) {
    await emit({
      type: 'error',
      reason: parsed.error === 'denylisted' ? 'denylisted' : 'unsafe_target',
    });
    return;
  }
  const target = parsed.value;
  const pathWithQuery = new URL(target.url).pathname + new URL(target.url).search;

  // robots.txt policy (docs/scanner-policy.md): refuse only when a group that names
  // XRayScanner disallows this path. A "User-agent: *" disallow is reported, not obeyed.
  const robotsUrl = new URL('/robots.txt', target.url).href;
  const robotsRes = await guardedFetch(robotsUrl, ctx, { maxBodyBytes: SMALL_BODY_CAP });
  let robots = { checked: false, wildcardDisallowsPath: false };
  if (robotsRes.ok) {
    const { status } = robotsRes.value;
    if (status >= 200 && status < 300) {
      const verdict = checkRobots(robotsRes.value.body.toString('utf8'), pathWithQuery);
      if (!verdict.allowedForScanner) {
        await emit({ type: 'error', reason: 'robots_disallowed' });
        return;
      }
      robots = { checked: true, wildcardDisallowsPath: verdict.wildcardDisallows };
    } else if (status >= 400 && status < 500) {
      // No robots.txt (or access denied to it): RFC 9309 treats this as no restrictions.
      robots = { checked: true, wildcardDisallowsPath: false };
    }
    // A 5xx answer leaves checked false: we could not read the site's wishes.
  }

  // B. Quick checks: the page itself (redirect chain, headers, size) and its TLS details.
  await emit({ type: 'status', stage: 'quick' });
  const page = await guardedFetch(target.url, ctx);
  if (!page.ok) {
    await emit({
      type: 'section',
      section: 'overview',
      status: 'failed',
      reason: toFailReason(page.error),
    });
    await emit({ type: 'done', reportId: job.scanId, durationMs: now() - started });
    return;
  }

  const final = new URL(page.value.finalUrl);
  let tls: { alpn: string | null } | null = null;
  if (final.protocol === 'https:') {
    const info = await tlsInfo(final.hostname, final.port === '' ? 443 : Number(final.port), ctx);
    if (info.ok) tls = { alpn: info.value.alpn };
  }

  const overview = buildOverview({
    inputUrl: target.url,
    fetch: {
      finalUrl: page.value.finalUrl,
      status: page.value.status,
      headers: page.value.headers,
      documentBytes: page.value.body.length,
      truncated: page.value.truncated,
      chain: page.value.chain,
    },
    tls,
    robots,
  });
  await emit({ type: 'section', section: 'overview', status: 'ok', data: overview });
  await emit({ type: 'done', reportId: job.scanId, durationMs: now() - started });
}
