import { detectBlockedBySite, dnsForSnapshot } from '@openhood/analyzers';
import type { SignalSnapshot } from '@openhood/detect';

// Cleaning applied to every fixture before it is written, because the fixtures are public.
//
// 1. Headers that echo the visitor (the capturing machine) are dropped: some CDNs reflect the
//    client address and location in debug headers (Akamai's akamai-request-bc carries both).
//    Any IP address left in header values, meta contents or JS global values is replaced.
//    Values that name the edge location serving the capture (and so the region it ran from)
//    are reduced: the colo suffix of cf-ray, Fastly and CloudFront POP names, GitHub's edge
//    region, the asn, country and edge entries of server-timing, and the local Google domain
//    ad scripts redirect to (google.com.xx). Words given in OPENHOOD_BENCH_REDACT are replaced
//    everywhere, for sites that redirect by location.
// 2. A document answered with a 4xx or 5xx status is not a usable snapshot: it is an error or
//    denial page, whether or not the blocked-by-site check recognized the vendor.
// 3. The blocked-by-site check runs again on the stored headers and cookie names, so fixtures
//    captured before a new challenge signature was added are reclassified.
// 4. A 200 page that made no request beyond its own document and loaded no script is excluded
//    as empty_page. That is what an unrecognized bot wall served with 200 looks like, and labels
//    from it would describe the wall, not the site.
// 5. Site text is left out: descriptive meta tags (description, keywords, og:*, twitter:*) are
//    dropped, and image and video file names are cut from request URLs, keeping the directory.
//    Rules never read either; both would put the site's own words in a public repository.

const CLIENT_ECHO =
  /^(akamai-request-bc|akamai-x-get-client-ip|x-akamai-edgescape|x-edgescape[\w-]*|true-client-ip|x-client-ip|x-real-ip|x-forwarded-for|cf-connecting-ip|cf-ipcountry|x-visitor-ip|x-asn[\w-]*|x-viewer-[\w-]*|cloudfront-viewer-[\w-]*|[\w-]*(?:geo|country|city)[\w-]*)$/i;

/** Header values reduced so they no longer name the edge location. */
const EDGE_LOCATION: Record<string, (v: string) => string> = {
  'cf-ray': (v) => v.replace(/-[a-z]{3}$/i, '-XXX'),
  'x-served-by': (v) =>
    v.replace(/\bcache-[a-z]{3}[\w-]*/gi, 'cache-xxx').replace(/^[a-z]{2,4}-dc$/i, 'XX-DC'),
  'cdn-edgestorageid': () => 'x',
  'x-amz-cf-pop': () => 'XXX',
  'x-github-edge-region': () => 'xxx',
  'x-azure-ref': () => 'xxx',
  // BunnyCDN names the serving edge in its server header (BunnyCDN-<pop>-<node>).
  server: (v) => v.replace(/^(BunnyCDN)-[\w-]+$/i, '$1'),
  'server-timing': (v) =>
    v
      .split(',')
      .filter(
        (e) =>
          !/^\s*(?:[\w-]*-)?(?:asn|country|edge|region|city|colo|pop|location|dc|host|ak_p)\b/i.test(
            e,
          ),
      )
      .join(','),
};

/**
 * Words that name where the capture ran (a country code, a city, the network's ASN, nearby
 * POP codes), comma separated in OPENHOOD_BENCH_REDACT. They come from the environment so that this
 * file does not name the place either. Sites that redirect by location put them in URLs.
 */
const LOCAL_WORDS = (process.env.OPENHOOD_BENCH_REDACT ?? '')
  .split(',')
  .map((w) => w.trim())
  .filter((w) => /^[\w.-]+$/.test(w))
  .map((w) => new RegExp(`(?<![a-z0-9])${w.replace(/[.-]/g, '\\$&')}(?![a-z0-9])`, 'gi'));

export function withoutLocalWords<T>(value: T, words: RegExp[] = LOCAL_WORDS): T {
  if (words.length === 0) return value;
  if (typeof value === 'string') {
    return words.reduce<string>((v, w) => v.replace(w, 'xx'), value) as T;
  }
  if (Array.isArray(value)) return value.map((v) => withoutLocalWords(v, words)) as T;
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, withoutLocalWords(v, words)]),
    ) as T;
  }
  return value;
}

/** Ad scripts redirect to the visitor's local Google domain; keep that it is Google, not where. */
const LOCAL_GOOGLE = /\/\/(www\.)?google\.(?:com?\.)?[a-z]{2}(?=[/:]|$)/gi;
export const withoutLocalGoogle = (url: string): string =>
  url.replace(LOCAL_GOOGLE, '//$1google.xx');
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6 = /\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b/gi;

export const redactAddresses = (value: string): string =>
  value.replace(IPV4, 'x.x.x.x').replace(IPV6, 'x:x:x:x');

/** Meta tags that carry the page's own text. No rule reads them. */
const DESCRIPTIVE_META = /^(?:description|(?:news_)?keywords|og:.*|twitter:.*)$/i;
/** Image and video files. GIF is left out: tracking pixels are GIFs and their names matter. */
const MEDIA_FILE = /\/[^/]+\.(?:avif|bmp|ico|jpe?g|mp4|png|svg|webm|webp)$/i;

/** Drops the file name of an image or video, keeping its directory: the name describes content. */
export function withoutMediaName(url: string): string {
  const q = url.search(/[?#]/);
  const path = q === -1 ? url : url.slice(0, q);
  return MEDIA_FILE.test(path) ? path.replace(MEDIA_FILE, '/') : url;
}

export function cleanSnapshot(s: SignalSnapshot): SignalSnapshot {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(s.headers)) {
    if (CLIENT_ECHO.test(k)) continue;
    const reduce = EDGE_LOCATION[k.toLowerCase()];
    headers[k] = redactAddresses(reduce ? reduce(v) : v);
  }
  const jsGlobals: SignalSnapshot['jsGlobals'] = {};
  for (const [k, v] of Object.entries(s.jsGlobals)) {
    jsGlobals[k] = typeof v === 'string' ? redactAddresses(v) : v;
  }
  return {
    ...s,
    headers,
    jsGlobals,
    meta: s.meta
      .filter((m) => !DESCRIPTIVE_META.test(m.key))
      .map((m) => ({ key: m.key, content: redactAddresses(m.content) })),
    requestUrls: [...new Set(s.requestUrls.map((u) => withoutLocalGoogle(withoutMediaName(u))))],
    scriptSrcs: s.scriptSrcs.map(withoutLocalGoogle),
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
  return withoutLocalWords(cleanFixtureParts(f));
}

function cleanFixtureParts<F extends CleanableFixture>(f: F): F {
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
  return f.snapshot ? { ...f, snapshot: cleanSnapshot(f.snapshot), extra: cleanExtra(f.extra) } : f;
}

/** Link hrefs in the labeling extras get the same media name cut as request URLs. */
function cleanExtra(extra: unknown): unknown {
  if (typeof extra !== 'object' || extra === null || !('links' in extra)) return extra;
  const links = (extra as { links: Array<{ rel: string; href: string }> }).links;
  return { ...extra, links: links.map((l) => ({ ...l, href: withoutMediaName(l.href) })) };
}
