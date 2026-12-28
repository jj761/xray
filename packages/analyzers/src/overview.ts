import { type Geo, locationLabel } from '@openhood/geo';
import type { Hop, OverviewSection, RawCapture } from '@openhood/shared';
import { detectBlockedBySite, type BlockVerdict } from './blocked.js';
import { summarizePage } from './page.js';

/** What stage B (quick checks) learned about the page. */
export interface OverviewInput {
  inputUrl: string;
  fetch: {
    finalUrl: string;
    status: number;
    headers: Record<string, string | string[] | undefined>;
    documentBytes: number;
    truncated: boolean;
    chain: Array<{ url: string; status?: number; ip?: string; location?: string }>;
    /** Start of the response body, for blocked-by-site signatures. */
    bodySnippet?: string;
  };
  /** Result of the TLS check for the final host, or null for plain HTTP or a failed check. */
  tls: { alpn: string | null } | null;
  robots: { checked: boolean; wildcardDisallowsPath: boolean };
  /** Stage C. Missing while the browser has not finished. */
  browser?: BrowserOutcome;
  /** Network, CDN and location lookups (packages/geo). Without it hosting stays unknown. */
  geo?: Pick<Geo, 'lookup' | 'hasDatabases'>;
}

export type BrowserOutcome =
  | {
      state: 'ok';
      capture: RawCapture;
      screenshots: { desktop: string | null; phone: string | null; missingReason: string | null };
    }
  | { state: 'failed'; reason: string };

const first = (v: string | string[] | undefined): string | null =>
  (Array.isArray(v) ? v[0] : v) ?? null;

/** True for alt-svc values such as `h3=":443"` or `h3-29=":443"`. */
const advertisesHttp3 = (altSvc: string | null): boolean =>
  altSvc !== null && /(^|[\s,;])h3(-\d+)?=/.test(altSvc);

function protocolOf(
  finalUrl: string,
  tls: OverviewInput['tls'],
): OverviewSection['http']['protocol'] {
  if (finalUrl.startsWith('http://')) return 'http/1.1';
  if (tls === null) return null; // HTTPS, but the handshake check did not run or failed
  if (tls.alpn === 'h2') return 'h2';
  if (tls.alpn === 'http/1.1') return 'http/1.1';
  return null;
}

/** Cookie names from Set-Cookie values, without the values. */
export function cookieNamesFrom(setCookie: string | string[] | undefined): string[] {
  const list = setCookie === undefined ? [] : Array.isArray(setCookie) ? setCookie : [setCookie];
  return list.map((c) => c.split('=', 1)[0]?.trim() ?? '').filter((n) => n !== '');
}

function quickCheckBlock(input: OverviewInput): BlockVerdict | null {
  return detectBlockedBySite({
    status: input.fetch.status,
    headers: input.fetch.headers,
    cookieNames: cookieNamesFrom(input.fetch.headers['set-cookie']),
    text: input.fetch.bodySnippet ?? '',
  });
}

function browserBlock(capture: RawCapture): BlockVerdict | null {
  return detectBlockedBySite({
    status: capture.document.status,
    headers: capture.document.headers,
    cookieNames: capture.document.setCookieNames,
    text: capture.document.textSnippet,
  });
}

function missingPage(reason: string): Pick<OverviewSection, 'page' | 'screenshots'> {
  return {
    page: {
      transferBytes: null,
      requestCount: null,
      loadMs: null,
      thirdPartyDomains: null,
      blockedRequests: null,
      missingReason: reason,
    },
    screenshots: { desktop: null, phone: null, missingReason: reason },
  };
}

/**
 * Overview section (PLAN.md section 12.1) from quick-check data plus, once it has run, the
 * recording pass. Fields that need data not collected yet are null with a stated reason (H3).
 *
 * Blocked by site: if the browser saw a bot challenge, or the browser did not run and the quick
 * check saw one, page numbers and screenshots are withheld, because they would describe the
 * challenge page and not the site.
 */
export function buildOverview(input: OverviewInput): OverviewSection {
  const { fetch, browser } = input;
  const redirectChain: Hop[] = fetch.chain.map((h) => ({
    url: h.url,
    ...(h.status !== undefined ? { status: h.status } : {}),
    ...(h.ip !== undefined ? { ip: h.ip } : {}),
    ...(h.location !== undefined ? { location: h.location } : {}),
  }));
  const finalIp = [...fetch.chain].reverse().find((h) => h.ip !== undefined)?.ip ?? null;

  const blockedBySite =
    browser?.state === 'ok' ? browserBlock(browser.capture) : quickCheckBlock(input);

  let pageParts: Pick<OverviewSection, 'page' | 'screenshots'>;
  if (browser === undefined) pageParts = missingPage('browser_pending');
  else if (blockedBySite !== null) pageParts = missingPage('blocked_by_site');
  else if (browser.state === 'failed') pageParts = missingPage(browser.reason);
  else {
    pageParts = {
      page: { ...summarizePage(browser.capture), missingReason: null },
      screenshots: browser.screenshots,
    };
  }

  return {
    schemaVersion: 1,
    inputUrl: input.inputUrl,
    finalUrl: fetch.finalUrl,
    redirectChain,
    http: {
      status: fetch.status,
      protocol: protocolOf(fetch.finalUrl, input.tls),
      h3Advertised: advertisesHttp3(first(fetch.headers['alt-svc'])),
      server: first(fetch.headers['server']),
      contentType: first(fetch.headers['content-type']),
      documentBytes: fetch.documentBytes,
      documentTruncated: fetch.truncated,
    },
    hosting: hostingOf(finalIp, input.geo),
    ...pageParts,
    blockedBySite,
    robots: input.robots,
  };
}

/** Hosting of the final address. A location only for an address that is not a CDN edge (H2). */
function hostingOf(ip: string | null, geo: OverviewInput['geo']): OverviewSection['hosting'] {
  const empty = { ip, edge: 'unknown' as const, asn: null, organization: null, location: null };
  if (ip === null) return { ...empty, missingReason: 'no_address' };
  if (!geo) return { ...empty, missingReason: 'ip_database_not_loaded' };
  const info = geo.lookup(ip);
  const base = { ip, asn: info.asn, organization: info.organization?.slice(0, 200) ?? null };
  if (info.edge === 'cdn') return { ...base, edge: 'cdn', location: null, missingReason: null };
  if (info.edge === 'origin-host') {
    return { ...base, edge: 'origin', location: locationLabel(info.location), missingReason: null };
  }
  return {
    ...empty,
    missingReason: geo.hasDatabases ? 'ip_not_in_database' : 'ip_database_not_loaded',
  };
}
