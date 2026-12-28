import {
  createEgressProxy,
  isIpLiteralHost,
  type EgressDecision,
  type EgressProxy,
  type GuardReason,
  type NetContext,
} from '@openhood/netguard';
import {
  CAPTURE_LIMITS,
  SCREENSHOT_MAX_BYTES,
  type CapturedCookie,
  type CapturedRequest,
  type CoverageEntry,
  type DomFacts,
  type FailReason,
  type LoadMilestones,
  type RawCapture,
  type TechProbe,
} from '@openhood/shared';
import type {
  BrowserContext,
  BrowserContextOptions,
  CDPSession,
  Page,
  Response as PlaywrightResponse,
} from 'playwright';
import { phoneUserAgent } from './browser/flags.js';
import { toFailReason } from './failures.js';
import type { BrowserPool } from './browser/pool.js';
import { installRouteGuard, type RouteGuardLog } from './browser/route-guard.js';
import { READ_DOM_SOURCE } from './dom-probe.js';
import { EMPTY_PROBE, probeExpression, sanitizeProbe, type ProbeRequest } from './tech-probe.js';

// Stage C, the recording pass (PLAN.md section 7.2): one desktop load with full capture, then
// a phone load for the phone screenshot. Both loads use one egress proxy built on the scan's
// own NetContext, so the browser and the quick checks share the same single DNS answer per
// hostname.

export interface RecordOptions {
  pool: BrowserPool;
  ctx: NetContext;
  /** JS global paths and selectors the detection rules need (PLAN.md section 11.3). */
  probe?: ProbeRequest;
  /** Appended to the stock browser User-Agent. */
  userAgentSuffix: string;
  /** Total time for both loads. */
  budgetMs: number;
  /** Defense layer 1. Only a test turns it off, to prove the proxy alone holds. */
  routeGuard?: boolean;
  /** Network idle wait after load is capped at this (PLAN.md: 15 s). */
  idleCapMs?: number;
  /** Test hook: called with the desktop page once navigation has started. */
  onPage?: (page: Page, cdp: CDPSession) => void;
  /** Proxy budgets, for the budget test. */
  proxyFactory?: (ctx: NetContext) => Promise<EgressProxy>;
}

export interface Screenshots {
  desktop: Buffer | null;
  phone: Buffer | null;
  /** Why a screenshot is missing, when one is. */
  missingReason: string | null;
}

export type RecordResult =
  | { ok: true; capture: RawCapture; screenshots: Screenshots }
  | { ok: false; reason: FailReason; detail?: string };

const DESKTOP: BrowserContextOptions = {
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  locale: 'en-US',
  timezoneId: 'UTC',
  serviceWorkers: 'block',
  acceptDownloads: false,
  permissions: [],
  bypassCSP: false,
  javaScriptEnabled: true,
};

const PHONE: BrowserContextOptions = {
  ...DESKTOP,
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};

const IDLE_QUIET_MS = 500;
const PHONE_BUDGET_MS = 10_000;
/** Errors that mean the page, context or browser is gone, as opposed to a network failure. */
const BROWSER_GONE =
  /Browser closed|has been closed|Target crashed|Page crashed|crashed|disconnected/i;
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);

/**
 * Chrome reports every failed CONNECT through the egress proxy as ERR_TUNNEL_CONNECTION_FAILED,
 * whether the proxy refused the target or simply could not reach it. The proxy's own decision
 * for the failing connection (the last one: at that point no subresource has been requested)
 * says which. A refusal keeps its reason; an admitted connection that failed is connect_error.
 */
export function tunnelFailReason(decisions: readonly EgressDecision[]): FailReason {
  const last = decisions.at(-1);
  if (!last) return 'unsafe_target';
  if (last.allowed) return 'connect_error';
  const reason = last.reason ?? '';
  if (reason.startsWith('budget_')) return 'budget_exceeded';
  return toFailReason({ reason: reason as GuardReason, detail: reason });
}

/** Maps a Chrome network error for the main document to a reason the report can show. */
export function failReasonForNetError(message: string): FailReason {
  if (/ERR_TIMED_OUT|Timeout .* exceeded/i.test(message)) return 'timeout';
  if (/ERR_CERT_|ERR_SSL_|ERR_BAD_SSL/i.test(message)) return 'tls_error';
  if (
    /ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY|ERR_BLOCKED_BY_CLIENT|ERR_ACCESS_DENIED/i.test(message)
  ) {
    return 'unsafe_target';
  }
  if (/ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED/i.test(message)) return 'dns_error';
  if (
    /ERR_CONNECTION_(REFUSED|RESET|CLOSED|FAILED)|ERR_EMPTY_RESPONSE|ERR_ADDRESS_UNREACHABLE/i.test(
      message,
    )
  ) {
    return 'connect_error';
  }
  if (/ERR_TOO_MANY_REDIRECTS/i.test(message)) return 'too_many_redirects';
  if (/Target (page|crashed)|crash|Browser closed|has been closed/i.test(message))
    return 'internal_error';
  return 'http_error';
}

/**
 * Remote address of a request. The proxy hides it from Chrome, so it comes from the scan's
 * pinned DNS answers instead. Matching rule: because every hostname resolves exactly once per
 * scan and every connection to it goes to that one pinned address, the address of a request
 * is a pure function of its hostname; no matching by time is needed or done. A request that
 * never reached the network (blocked, failed before connecting, served from cache) has none.
 */
export function remoteIpFor(url: string, ctx: NetContext, reachedNetwork: boolean): string | null {
  if (!reachedNetwork) return null;
  let hostname: string;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIpLiteralHost(hostname)) return host;
  return ctx.pinned.get(host) ?? null;
}

interface PendingRequest {
  entry: CapturedRequest;
  startTs: number;
  requestTime: number | null;
  headersEndMs: number | null;
}

/** Collects CDP Network events into CapturedRequest entries. */
class NetworkRecorder {
  readonly done: CapturedRequest[] = [];
  private readonly pending = new Map<string, PendingRequest>();
  private navStartTs: number | null = null;
  private total = 0;
  inflight = 0;
  lastActivity = Date.now();

  constructor(private readonly ctx: NetContext) {}

  get truncated(): boolean {
    return this.total > CAPTURE_LIMITS.requests;
  }

  attach(cdp: CDPSession): void {
    cdp.on('Network.requestWillBeSent', (e) => {
      if (this.navStartTs === null) this.navStartTs = e.timestamp;
      const previous = this.pending.get(e.requestId);
      if (previous && e.redirectResponse) {
        // Same request id on a redirect: the previous hop is finished.
        previous.entry.status = e.redirectResponse.status;
        previous.entry.protocol = e.redirectResponse.protocol ?? null;
        previous.entry.transferBytes = Math.round(e.redirectResponse.encodedDataLength ?? 0);
        this.finish(e.requestId, e.timestamp);
      }
      this.total++;
      this.touch(+1);
      if (this.total > CAPTURE_LIMITS.requests) return;
      this.pending.set(e.requestId, {
        startTs: e.timestamp,
        requestTime: null,
        headersEndMs: null,
        entry: {
          url: cut(e.request.url, 2048),
          method: e.request.method,
          resourceType: e.type ?? 'Other',
          initiator: e.initiator?.type ?? 'other',
          status: null,
          mimeType: null,
          protocol: null,
          remoteIp: null,
          transferBytes: 0,
          decodedBytes: 0,
          fromCache: false,
          failure: null,
          timing: null,
          responseHeaders: {},
        },
      });
    });
    cdp.on('Network.requestServedFromCache', (e) => {
      const p = this.pending.get(e.requestId);
      if (p) p.entry.fromCache = true;
    });
    cdp.on('Network.responseReceived', (e) => {
      const p = this.pending.get(e.requestId);
      if (!p) return;
      const r = e.response;
      p.entry.status = r.status;
      p.entry.mimeType = r.mimeType ?? null;
      p.entry.protocol = r.protocol ?? null;
      p.entry.fromCache ||= Boolean(r.fromDiskCache || r.fromPrefetchCache);
      p.entry.responseHeaders = storeHeaders(r.headers ?? {});
      if (r.timing) {
        p.requestTime = r.timing.requestTime;
        p.headersEndMs = r.timing.receiveHeadersEnd;
        p.entry.timing = timingOf(r.timing, this.navStartTs ?? r.timing.requestTime);
      }
    });
    cdp.on('Network.dataReceived', (e) => {
      const p = this.pending.get(e.requestId);
      if (p) p.entry.decodedBytes += e.dataLength;
    });
    cdp.on('Network.loadingFinished', (e) => {
      const p = this.pending.get(e.requestId);
      if (p) p.entry.transferBytes = Math.round(e.encodedDataLength);
      this.finish(e.requestId, e.timestamp);
    });
    cdp.on('Network.loadingFailed', (e) => {
      const p = this.pending.get(e.requestId);
      if (p)
        p.entry.failure = cut(e.blockedReason ? `blocked:${e.blockedReason}` : e.errorText, 120);
      this.finish(e.requestId, e.timestamp);
    });
  }

  private touch(delta: number): void {
    this.inflight = Math.max(0, this.inflight + delta);
    this.lastActivity = Date.now();
  }

  private finish(requestId: string, ts: number): void {
    const p = this.pending.get(requestId);
    this.touch(-1);
    if (!p) return;
    this.pending.delete(requestId);
    const e = p.entry;
    if (e.timing && p.requestTime !== null && p.headersEndMs !== null) {
      e.timing.downloadMs = round((ts - p.requestTime) * 1000 - p.headersEndMs);
    }
    const reached = e.status !== null && !e.fromCache;
    e.remoteIp = remoteIpFor(e.url, this.ctx, reached);
    this.done.push(e);
  }

  /** Requests still open at the end are kept, marked as not finished. */
  flush(): CapturedRequest[] {
    for (const [id, p] of this.pending) {
      p.entry.failure ??= 'not_finished';
      this.pending.delete(id);
      this.done.push(p.entry);
    }
    return this.done;
  }
}

const round = (n: number) => Math.round(n * 10) / 10;

interface CdpTiming {
  requestTime: number;
  dnsStart: number;
  dnsEnd: number;
  connectStart: number;
  connectEnd: number;
  sslStart: number;
  sslEnd: number;
  sendEnd: number;
  receiveHeadersEnd: number;
}

/**
 * Phases from Chrome's resource timing. Behind the proxy Chrome does no DNS itself (dnsMs is
 * -1) and "connect" is the connection to the proxy plus the tunnel setup, so these phases
 * describe the scanner's view, not a visitor's. TLS is reported separately from connect.
 */
function timingOf(t: CdpTiming, navStartTs: number): CapturedRequest['timing'] {
  const span = (a: number, b: number) => (a >= 0 && b >= 0 ? round(b - a) : -1);
  const tls = span(t.sslStart, t.sslEnd);
  const connect = span(t.connectStart, t.connectEnd);
  return {
    startMs: round((t.requestTime - navStartTs) * 1000),
    dnsMs: span(t.dnsStart, t.dnsEnd),
    connectMs: connect >= 0 && tls >= 0 ? round(connect - tls) : connect,
    tlsMs: tls,
    waitMs: span(t.sendEnd, t.receiveHeadersEnd),
    downloadMs: -1,
  };
}

/** Response headers to keep: lowercased, truncated, and Set-Cookie reduced to cookie names. */
export function storeHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  let n = 0;
  for (const [rawName, value] of Object.entries(headers)) {
    if (n++ >= CAPTURE_LIMITS.headersPerResponse) break;
    const name = rawName.toLowerCase();
    if (name === 'set-cookie') {
      out[name] = String(value)
        .split('\n')
        .map((c) => c.split('=', 1)[0]?.trim() ?? '')
        .filter((c) => c !== '')
        .join(', ');
    } else {
      out[name] = cut(String(value), CAPTURE_LIMITS.headerValueChars);
    }
  }
  return out;
}

/** Bytes used out of the total, from V8 block coverage ranges (inner ranges override outer). */
export function usedBytesFromRanges(
  total: number,
  ranges: Array<{ startOffset: number; endOffset: number; count: number }>,
): number {
  if (total === 0) return 0;
  const used = new Uint8Array(total);
  const sorted = [...ranges].sort(
    (a, b) => b.endOffset - b.startOffset - (a.endOffset - a.startOffset),
  );
  for (const r of sorted) {
    used.fill(r.count > 0 ? 1 : 0, Math.max(0, r.startOffset), Math.min(total, r.endOffset));
  }
  let n = 0;
  for (const b of used) n += b;
  return n;
}

function logMessages(): { count: number; first: string[] } {
  return { count: 0, first: [] };
}

function pushMessage(log: { count: number; first: string[] }, text: string): void {
  log.count++;
  if (log.first.length < CAPTURE_LIMITS.messages) {
    log.first.push(cut(text, CAPTURE_LIMITS.messageChars));
  }
}

const EMPTY_DOM: DomFacts = { title: '', meta: [], scriptSrcs: [], links: [], inlineScripts: 0 };

async function waitNetworkIdle(
  rec: NetworkRecorder,
  capMs: number,
  deadline: number,
): Promise<{ at: number | null; capped: boolean }> {
  const until = Math.min(Date.now() + capMs, deadline);
  while (Date.now() < until) {
    if (rec.inflight === 0 && Date.now() - rec.lastActivity >= IDLE_QUIET_MS) {
      return { at: rec.lastActivity + IDLE_QUIET_MS, capped: false };
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { at: null, capped: true };
}

/** Above-the-fold screenshot as WebP, re-encoded at lower quality until it fits the cap. */
export async function screenshotWebp(
  cdp: CDPSession,
  width: number,
  height: number,
): Promise<Buffer | null> {
  for (const quality of [80, 60, 40, 25]) {
    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'webp',
      quality,
      clip: { x: 0, y: 0, width, height, scale: 1 },
      captureBeyondViewport: false,
    });
    const buf = Buffer.from(data, 'base64');
    if (buf.length <= SCREENSHOT_MAX_BYTES) return buf;
  }
  return null;
}

function toCookie(c: Awaited<ReturnType<BrowserContext['cookies']>>[number]): CapturedCookie {
  return {
    name: cut(c.name, 200),
    domain: c.domain,
    path: c.path,
    expires: c.expires,
    httpOnly: c.httpOnly,
    secure: c.secure,
    sameSite: c.sameSite ?? null,
  };
}

/** Runs both loads. Never throws; every failure becomes a reason. */
export async function recordPage(url: string, options: RecordOptions): Promise<RecordResult> {
  const { pool, ctx } = options;
  const started = Date.now();
  const deadline = started + options.budgetMs;
  const proxy = await (options.proxyFactory ?? ((c) => createEgressProxy(c)))(ctx);
  const guardLogs: RouteGuardLog[] = [];
  const useGuard = options.routeGuard ?? true;

  try {
    const stockUa = await pool.userAgent();
    const desktopUa = `${stockUa} ${options.userAgentSuffix}`;

    // Desktop load with full capture.
    const desktop = await pool.run(
      { ...DESKTOP, userAgent: desktopUa, proxy: { server: proxy.url } },
      Math.max(1000, deadline - Date.now()),
      async (context) => {
        if (useGuard) guardLogs.push(await installRouteGuard(context, ctx));
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        const rec = new NetworkRecorder(ctx);
        rec.attach(cdp);
        await cdp.send('Network.enable');
        await page.coverage.startJSCoverage({ resetOnNavigation: false });
        await page.coverage.startCSSCoverage({ resetOnNavigation: false });

        const errors = logMessages();
        const pageErrors = logMessages();
        page.on('console', (m) => {
          if (m.type() === 'error') pushMessage(errors, m.text());
        });
        page.on('pageerror', (e) => pushMessage(pageErrors, String(e?.message ?? e)));

        const navStart = Date.now();
        const milestones: LoadMilestones = {
          domContentLoadedMs: null,
          loadMs: null,
          networkIdleMs: null,
          networkIdleCapped: false,
        };
        page.once(
          'domcontentloaded',
          () => (milestones.domContentLoadedMs = Date.now() - navStart),
        );
        page.once('load', () => (milestones.loadMs = Date.now() - navStart));
        // The document the page ended on: the last main frame navigation that got a real
        // (non redirect) response. page.url() is not used, because after a client side
        // navigation to a blocked address it shows the address of Chrome's error page.
        let lastDocument: PlaywrightResponse | null = null;
        page.on('response', (r) => {
          const status = r.status();
          if (status >= 300 && status < 400) return;
          if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) lastDocument = r;
        });
        // A renderer crash does not always make goto reject: it can leave goto waiting for a
        // load event that never comes, until the budget runs out. Fail the scan as soon as the
        // page reports the crash, during the load and while waiting for the network to settle.
        const crash = new Promise<never>((_, reject) => {
          page.once('crash', () => reject(new Error('Page crashed')));
        });
        crash.catch(() => undefined);
        options.onPage?.(page, cdp);

        let response;
        try {
          response = await Promise.race([
            page.goto(url, {
              waitUntil: 'load',
              timeout: Math.max(1000, deadline - Date.now()),
            }),
            crash,
          ]);
        } catch (error) {
          const message = String((error as Error)?.message ?? error);
          // The browser or the page died: that is the scanner's failure, not the site's. Let
          // the pool see it so the outcome is "crashed" and the browser is replaced.
          if (BROWSER_GONE.test(message)) throw error;
          const failed = /ERR_TUNNEL_CONNECTION_FAILED/i.test(message)
            ? tunnelFailReason(proxy.decisions)
            : failReasonForNetError(message);
          return { failed } as const;
        }
        if (!response) return { failed: 'http_error' } as const;
        const doc: PlaywrightResponse = lastDocument ?? response;

        const idle = await Promise.race([
          waitNetworkIdle(rec, options.idleCapMs ?? 15_000, deadline - 2000),
          crash,
        ]);
        milestones.networkIdleMs = idle.at === null ? null : idle.at - navStart;
        milestones.networkIdleCapped = idle.capped;

        let dom: DomFacts & { html: string } = { ...EMPTY_DOM, html: '' };
        try {
          dom = (await page.evaluate(
            `(${READ_DOM_SOURCE})(${JSON.stringify(CAPTURE_LIMITS)})`,
          )) as DomFacts & { html: string };
        } catch {
          // A page that breaks DOM reading still gets a report, without DOM facts.
        }
        let probe: TechProbe = EMPTY_PROBE;
        if (
          options.probe &&
          (options.probe.paths.length > 0 || options.probe.selectors.length > 0)
        ) {
          try {
            probe = sanitizeProbe(
              await page.evaluate(probeExpression(options.probe)),
              options.probe,
            );
          } catch {
            // Same: no probe results, the rest of the report stands.
          }
        }
        const headersArray = await doc.headersArray().catch(() => []);
        const headers: Record<string, string> = {};
        const setCookieNames: string[] = [];
        for (const { name, value } of headersArray) {
          const lower = name.toLowerCase();
          if (lower === 'set-cookie') {
            const n = value.split('=', 1)[0]?.trim();
            if (n) setCookieNames.push(n);
          } else {
            headers[lower] = cut(value, CAPTURE_LIMITS.headerValueChars);
          }
        }

        const jsCov = await page.coverage.stopJSCoverage().catch(() => []);
        const cssCov = await page.coverage.stopCSSCoverage().catch(() => []);
        const js: CoverageEntry[] = jsCov
          .filter((e) => /^https?:/i.test(e.url))
          .map((e) => {
            const total = e.source?.length ?? 0;
            return {
              url: cut(e.url, 2048),
              totalBytes: total,
              usedBytes: usedBytesFromRanges(
                total,
                e.functions.flatMap((f) => f.ranges),
              ),
            };
          });
        const css: CoverageEntry[] = cssCov
          .filter((e) => /^https?:/i.test(e.url))
          .map((e) => ({
            url: cut(e.url, 2048),
            totalBytes: e.text?.length ?? 0,
            usedBytes: e.ranges.reduce((sum, r) => sum + (r.end - r.start), 0),
          }));
        const bySize = (a: CoverageEntry, b: CoverageEntry) => b.totalBytes - a.totalBytes;

        const cookies = (await context.cookies().catch(() => []))
          .slice(0, CAPTURE_LIMITS.cookies)
          .map(toCookie);
        const shot = await screenshotWebp(cdp, 1440, 900).catch(() => null);
        const { html, ...domFacts } = dom;

        return {
          failed: null,
          shot,
          partial: {
            finalUrl: doc.url(),
            document: {
              url: doc.url(),
              status: doc.status(),
              headers,
              setCookieNames,
              textSnippet: html,
            },
            milestones,
            requests: rec.flush(),
            requestsTruncated: rec.truncated,
            coverage: {
              js: js.sort(bySize).slice(0, CAPTURE_LIMITS.coverageEntries),
              css: css.sort(bySize).slice(0, CAPTURE_LIMITS.coverageEntries),
            },
            console: { errors, pageErrors },
            cookies,
            dom: domFacts,
            probe,
          },
        } as const;
      },
      { moreLoads: true },
    );

    if (!desktop.ok)
      return {
        ok: false,
        reason:
          desktop.reason === 'timeout'
            ? 'timeout'
            : desktop.reason === 'too_much_memory'
              ? 'budget_exceeded'
              : 'internal_error',
      };
    if (desktop.value.failed !== null) return { ok: false, reason: desktop.value.failed };
    const { partial, shot } = desktop.value;

    // Phone load, only for its screenshot (PLAN.md section 9.6 counts it as the second load).
    let phoneShot: Buffer | null = null;
    let phoneMissing: string | null = null;
    // The phone load only feeds a screenshot, so it gets at most 10 s of what is left.
    const left = Math.min(deadline - Date.now(), PHONE_BUDGET_MS);
    if (left < 2000) {
      phoneMissing = 'timeout';
    } else {
      const phone = await pool.run(
        { ...PHONE, userAgent: phoneUserAgent(desktopUa), proxy: { server: proxy.url } },
        left,
        async (context) => {
          if (useGuard) guardLogs.push(await installRouteGuard(context, ctx));
          const page = await context.newPage();
          await page.goto(url, {
            waitUntil: 'load',
            timeout: Math.max(1000, deadline - Date.now()),
          });
          const cdp = await context.newCDPSession(page);
          return screenshotWebp(cdp, 390, 844);
        },
        { sameScan: true },
      );
      if (phone.ok) phoneShot = phone.value;
      else phoneMissing = phone.reason === 'timeout' ? 'timeout' : 'phone_load_failed';
    }

    const stats = proxy.stats();
    const capture: RawCapture = {
      ...partial,
      egress: {
        requests: stats.requests,
        blocked: stats.blocked,
        bytes: stats.bytes,
        budgetExhausted: stats.budgetExhausted,
        blockedSamples: proxy.decisions
          .filter((d) => !d.allowed)
          .slice(0, 50)
          .map((d) => ({ host: d.host, port: d.port, reason: d.reason ?? 'blocked' })),
        blockedInBrowser: guardLogs.reduce((n, l) => n + l.blocked, 0),
      },
    };
    const missingReason =
      shot === null
        ? 'screenshot_failed'
        : phoneShot === null
          ? (phoneMissing ?? 'screenshot_failed')
          : null;
    return { ok: true, capture, screenshots: { desktop: shot, phone: phoneShot, missingReason } };
  } catch (error) {
    return {
      ok: false,
      reason: 'internal_error',
      detail: String((error as Error)?.message ?? error),
    };
  } finally {
    await proxy.close();
  }
}
