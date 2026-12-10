import { detectBlockedBySite, dnsForSnapshot } from '@xray/analyzers';
import type { SignalSnapshot } from '@xray/detect';

// Cleaning applied to every fixture before it is written, because the fixtures are public.
//
// 1. Headers that echo the visitor (the capturing machine) are dropped: some CDNs reflect the
//    client address and location in debug headers (Akamai's akamai-request-bc carries both).
//    Any IP address left in header values, meta contents or JS global values is replaced.
// 2. A document answered with a 4xx or 5xx status is not a usable snapshot: it is an error or
//    denial page, whether or not the blocked-by-site check recognized the vendor.
// 3. The blocked-by-site check runs again on the stored headers and cookie names, so fixtures
//    captured before a new challenge signature was added are reclassified.
// 4. A 200 page that made no request beyond its own document and loaded no script is excluded
//    as empty_page. That is what an unrecognized bot wall served with 200 looks like, and labels
//    from it would describe the wall, not the site.

const CLIENT_ECHO =
  /^(akamai-request-bc|akamai-x-get-client-ip|x-akamai-edgescape|true-client-ip|x-client-ip|x-real-ip|x-forwarded-for|cf-connecting-ip|x-visitor-ip|x-geo[\w-]*|x-country[\w-]*|x-client-geo[\w-]*)$/i;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6 = /\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b/gi;

export const redactAddresses = (value: string): string =>
  value.replace(IPV4, 'x.x.x.x').replace(IPV6, 'x:x:x:x');

export function cleanSnapshot(s: SignalSnapshot): SignalSnapshot {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(s.headers)) {
    if (!CLIENT_ECHO.test(k)) headers[k] = redactAddresses(v);
  }
  const jsGlobals: SignalSnapshot['jsGlobals'] = {};
  for (const [k, v] of Object.entries(s.jsGlobals)) {
    jsGlobals[k] = typeof v === 'string' ? redactAddresses(v) : v;
  }
  return {
    ...s,
    headers,
    jsGlobals,
    meta: s.meta.map((m) => ({ key: m.key, content: redactAddresses(m.content) })),
    // The same DNS reduction as live scans (only MX, NS, CNAME and SPF), for older fixtures.
    dns: dnsForSnapshot(s.dns),
  };
}

export interface CleanableFixture {
  status: string;
  detail: string | null;
  documentStatus: number | null;
  snapshot: SignalSnapshot | null;
  extra: unknown;
}

export function cleanFixture<F extends CleanableFixture>(f: F): F {
  if (f.status === 'ok' && f.documentStatus !== null && f.documentStatus >= 400) {
    return {
      ...f,
      status: 'http_error',
      detail: String(f.documentStatus),
      snapshot: null,
      extra: null,
    };
  }
  if (f.status === 'ok' && f.snapshot && f.documentStatus !== null) {
    const blocked = detectBlockedBySite({
      status: f.documentStatus,
      headers: f.snapshot.headers,
      cookieNames: f.snapshot.cookies,
      text: '',
    });
    if (blocked) {
      return {
        ...f,
        status: 'blocked_by_site',
        detail: blocked.vendor,
        snapshot: null,
        extra: null,
      };
    }
  }
  if (
    f.status === 'ok' &&
    f.snapshot &&
    f.snapshot.requestUrls.length <= 1 &&
    f.snapshot.scriptSrcs.length === 0
  ) {
    return {
      ...f,
      status: 'empty_page',
      detail: f.snapshot.headers['content-type'] ?? null,
      snapshot: null,
      extra: null,
    };
  }
  return f.snapshot ? { ...f, snapshot: cleanSnapshot(f.snapshot) } : f;
}
