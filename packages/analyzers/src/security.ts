import type { IpInfo } from '@openhood/geo';
import {
  HSTS_MIN_MAX_AGE,
  PRIVACY_TRACKER_CATEGORIES,
  privacyGrade,
  securityGrade,
  type SecurityChecks,
} from '@openhood/scoring';
import type {
  CheckStatus,
  RawCapture,
  SecuritySection,
  ThirdPartyCategory,
} from '@openhood/shared';
import thirdPartyWeb from 'third-party-web/nostats-subset.js';
import { siteOf } from './page.js';
import { partyOf } from './speed.js';

// Security and privacy section (PLAN.md section 12.2). Every check gives pass, weak or missing
// with a one-line reason; the grades come from @openhood/scoring. Missing data stays missing (H3),
// and a location is given only for an address that is not a CDN edge (H2).

// third-party-web is a CommonJS module: Node gives it to ESM code as a default export only.
const { getEntity } = thirdPartyWeb;

/** What the TLS check read from the certificate (see tlsInfo in packages/netguard). */
export interface TlsFacts {
  protocol: string | null;
  cipher: string | null;
  chainVerified: boolean;
  chainError: string | null;
  hostnameMatches: boolean;
  subject: string | null;
  issuer: string | null;
  altNames: string[];
  validFrom: string | null;
  validTo: string | null;
  daysToExpiry: number | null;
}

export interface SecurityInput {
  /** Final address of the page, from the direct fetch. */
  finalUrl: string;
  /** Response headers of the final page, from the direct fetch. */
  headers: Record<string, string | string[] | undefined>;
  /** The TLS check: its facts, the reason it failed, or null for a plain HTTP page. */
  tls: { ok: true; facts: TlsFacts } | { ok: false; reason: string } | null;
  /** What the http:// address did, or null when it was not checked. */
  httpRedirect: SecuritySection['https']['httpRedirect'];
  /** TXT records of the registrable domain and of _dmarc.<domain>; null when DNS failed. */
  dns: { txt: string[]; dmarc: string[] } | null;
  /** The recording; null when the browser could not load the page, with the reason. */
  capture: RawCapture | null;
  captureMissingReason: string | null;
  /** Network, CDN and location of an address (packages/geo). */
  lookup: (ip: string) => IpInfo;
}

const VALUE_CHARS = 300;
const DAY_S = 86_400;

function headerMap(headers: SecurityInput['headers']): Map<string, string> {
  const map = new Map<string, string>();
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    map.set(name.toLowerCase(), Array.isArray(value) ? value.join(', ') : value);
  }
  return map;
}

type HeaderRow = SecuritySection['headers'][number];
const row = (
  name: string,
  status: CheckStatus,
  value: string | undefined,
  reason: string,
): HeaderRow => ({
  name,
  status,
  value: value === undefined ? null : value.slice(0, VALUE_CHARS),
  reason,
});

/** Directives of each policy in a CSP header (several policies are separated by commas). */
function cspPolicies(value: string): Array<Map<string, string[]>> {
  return value
    .split(',')
    .map((policy) => {
      const directives = new Map<string, string[]>();
      for (const part of policy.split(';')) {
        const [name, ...sources] = part.trim().split(/\s+/);
        if (!name) continue;
        const key = name.toLowerCase();
        // The first occurrence of a directive wins.
        if (!directives.has(key))
          directives.set(
            key,
            sources.map((s) => s.toLowerCase()),
          );
      }
      return directives;
    })
    .filter((d) => d.size > 0);
}

/** Sources that make browsers ignore 'unsafe-inline' (CSP level 2 and 3). */
const cancelsUnsafeInline = (s: string) =>
  s.startsWith("'nonce-") || /^'sha(256|384|512)-/.test(s) || s === "'strict-dynamic'";

interface CspFacts {
  row: HeaderRow;
  present: boolean;
  scriptsStrict: boolean;
  frameAncestors: boolean;
}

function csp(headers: Map<string, string>): CspFacts {
  const name = 'Content-Security-Policy';
  const value = headers.get('content-security-policy');
  if (value === undefined) {
    const reportOnly = headers.has('content-security-policy-report-only');
    return {
      row: row(
        name,
        'missing',
        undefined,
        reportOnly
          ? 'Only the Report-Only header is sent, which reports problems but blocks nothing.'
          : 'Not sent: nothing limits where scripts can load from.',
      ),
      present: false,
      scriptsStrict: false,
      frameAncestors: false,
    };
  }
  const policies = cspPolicies(value);
  const scriptRules = policies.map((p) => p.get('script-src') ?? p.get('default-src') ?? null);
  // With several policies a script must pass all of them, so one strict policy is enough.
  const strictRule = scriptRules.find(
    (r) => r !== null && (!r.includes("'unsafe-inline'") || r.some(cancelsUnsafeInline)),
  );
  const scriptsStrict = strictRule !== undefined;
  const unsafeEval =
    scriptRules.every((r) => r === null || r.includes("'unsafe-eval'")) &&
    scriptRules.some((r) => r !== null);
  const frameAncestors = policies.some((p) => p.has('frame-ancestors'));
  let status: CheckStatus = 'pass';
  let reason = 'Limits where scripts can load from.';
  if (scriptRules.every((r) => r === null)) {
    status = 'weak';
    reason = 'Sent, but it has no script-src or default-src, so scripts are not limited.';
  } else if (!scriptsStrict) {
    status = 'weak';
    reason = "Allows 'unsafe-inline' scripts, so an injected inline script would run.";
  } else if (unsafeEval) {
    status = 'weak';
    reason = "Allows 'unsafe-eval', so scripts can run code built from strings.";
  }
  return { row: row(name, status, value, reason), present: true, scriptsStrict, frameAncestors };
}

function hsts(
  headers: Map<string, string>,
  pageIsHttps: boolean,
): { row: HeaderRow; pass: boolean } {
  const name = 'Strict-Transport-Security';
  const value = headers.get('strict-transport-security');
  if (!pageIsHttps) {
    return {
      row: row(name, 'missing', value, 'The page is not on HTTPS, so HSTS cannot apply.'),
      pass: false,
    };
  }
  if (value === undefined) {
    return {
      row: row(name, 'missing', value, 'Not sent: a first visit can start over plain HTTP.'),
      pass: false,
    };
  }
  const maxAge = /max-age\s*=\s*"?(\d+)/i.exec(value);
  const seconds = maxAge?.[1] === undefined ? null : Number(maxAge[1]);
  const subdomains = /includesubdomains/i.test(value);
  if (seconds === null) {
    return { row: row(name, 'weak', value, 'No max-age, so browsers ignore it.'), pass: false };
  }
  const days = Math.floor(seconds / DAY_S);
  if (seconds < HSTS_MIN_MAX_AGE) {
    return {
      row: row(
        name,
        'weak',
        value,
        `max-age is ${days} days; at least ${HSTS_MIN_MAX_AGE / DAY_S} days is recommended.`,
      ),
      pass: false,
    };
  }
  return {
    row: row(
      name,
      'pass',
      value,
      `HTTPS only for ${days} days${subdomains ? ', subdomains included' : '; subdomains not included'}.`,
    ),
    pass: true,
  };
}

function noSniff(headers: Map<string, string>): HeaderRow {
  const value = headers.get('x-content-type-options');
  if (value === undefined) {
    return row(
      'X-Content-Type-Options',
      'missing',
      value,
      'Not sent: browsers may guess file types.',
    );
  }
  return value.trim().toLowerCase() === 'nosniff'
    ? row('X-Content-Type-Options', 'pass', value, 'Browsers will not guess file types.')
    : row('X-Content-Type-Options', 'weak', value, 'Only nosniff has an effect.');
}

function frameOptions(headers: Map<string, string>, frameAncestors: boolean): HeaderRow {
  const name = 'X-Frame-Options';
  const value = headers.get('x-frame-options');
  if (frameAncestors) {
    return row(name, 'pass', value, 'CSP frame-ancestors controls which sites may frame the page.');
  }
  if (value === undefined) {
    return row(name, 'missing', value, 'Not sent: other sites can show this page in a frame.');
  }
  const v = value.trim().toUpperCase();
  if (v === 'DENY' || v === 'SAMEORIGIN') {
    return row(name, 'pass', value, 'Other sites cannot show this page in a frame.');
  }
  return row(name, 'weak', value, 'Current browsers support only DENY and SAMEORIGIN.');
}

const REFERRER_POLICIES = new Set([
  'no-referrer',
  'no-referrer-when-downgrade',
  'origin',
  'origin-when-cross-origin',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
  'unsafe-url',
]);
const LEAKY_REFERRER = new Set(['unsafe-url', 'no-referrer-when-downgrade']);

function referrerPolicy(headers: Map<string, string>): HeaderRow {
  const name = 'Referrer-Policy';
  const value = headers.get('referrer-policy');
  if (value === undefined) {
    return row(
      name,
      'missing',
      value,
      'Not sent: the browser default decides what other sites see.',
    );
  }
  // With several values, the last one the browser knows wins.
  const known = value
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter((v) => REFERRER_POLICIES.has(v));
  const effective = known.at(-1);
  if (effective === undefined) return row(name, 'weak', value, 'Not a value browsers know.');
  if (LEAKY_REFERRER.has(effective)) {
    return row(name, 'weak', value, `${effective} sends the full address to other sites.`);
  }
  return row(name, 'pass', value, `${effective}: other sites do not see full addresses.`);
}

function permissionsPolicy(headers: Map<string, string>): HeaderRow {
  const value = headers.get('permissions-policy');
  return value === undefined
    ? row('Permissions-Policy', 'missing', value, 'Not sent: browser features keep their defaults.')
    : row(
        'Permissions-Policy',
        'pass',
        value,
        'Limits which browser features the page and its frames can use.',
      );
}

function openerPolicy(headers: Map<string, string>): HeaderRow {
  const name = 'Cross-Origin-Opener-Policy';
  const value = headers.get('cross-origin-opener-policy');
  if (value === undefined) {
    return row(name, 'missing', value, 'Not sent: pages this one opens can keep a handle to it.');
  }
  const v = value.trim().toLowerCase().split(';')[0]?.trim();
  return v === 'same-origin' || v === 'same-origin-allow-popups' || v === 'noopener-allow-popups'
    ? row(name, 'pass', value, 'Isolates the page from windows of other sites.')
    : row(name, 'weak', value, 'Does not isolate the page from windows of other sites.');
}

/** Why the certificate is not valid, in words, or null when it is. */
export function certificateProblem(tls: TlsFacts): string | null {
  if (tls.daysToExpiry !== null && tls.daysToExpiry < 0) {
    const days = -tls.daysToExpiry;
    return `expired ${days} day${days === 1 ? '' : 's'} ago`;
  }
  if (!tls.chainVerified) return `not trusted: ${tls.chainError ?? 'the chain does not verify'}`;
  if (!tls.hostnameMatches) return 'not issued for this host name';
  return null;
}

type EmailPart = SecuritySection['email'];

function spf(txt: string[]): NonNullable<EmailPart['spf']> {
  const records = txt.filter((t) => /^v=spf1(\s|$)/i.test(t.trim()));
  const base = { all: null } as const;
  if (records.length === 0) {
    return {
      ...base,
      status: 'missing',
      value: null,
      reason: 'No SPF record, so mail servers cannot check which servers may send for this domain.',
    };
  }
  const record = (records[0] as string).slice(0, VALUE_CHARS);
  if (records.length > 1) {
    return {
      ...base,
      status: 'weak',
      value: record,
      reason: 'More than one SPF record, which receivers treat as an error.',
    };
  }
  const all = /(?:^|\s)([-~?+]?)all(?:\s|$)/i.exec(record);
  if (!all) {
    const redirect = /(?:^|\s)redirect=(\S+)/i.exec(record);
    return redirect
      ? { ...base, status: 'pass', value: record, reason: `Delegated to ${redirect[1]}.` }
      : {
          ...base,
          status: 'weak',
          value: record,
          reason: 'No "all" rule, so mail from other servers is not judged.',
        };
  }
  const qualifier = (all[1] === '' ? '+' : all[1]) as '-' | '~' | '?' | '+';
  const value = `${qualifier}all` as const;
  switch (qualifier) {
    case '-':
      return {
        status: 'pass',
        all: value,
        value: record,
        reason: 'Mail from other servers should be rejected.',
      };
    case '~':
      return {
        status: 'pass',
        all: value,
        value: record,
        reason: 'Mail from other servers should be marked as suspicious.',
      };
    case '?':
      return {
        status: 'weak',
        all: value,
        value: record,
        reason: '?all takes no position on mail from other servers.',
      };
    default:
      return {
        status: 'weak',
        all: value,
        value: record,
        reason: '+all lets any server send mail for this domain.',
      };
  }
}

function dmarc(records: string[]): NonNullable<EmailPart['dmarc']> {
  const record = records.find((t) => /^v=DMARC1(\s|;|$)/i.test(t.trim()));
  if (record === undefined) {
    return {
      status: 'missing',
      policy: null,
      value: null,
      reason: 'No DMARC record, so receivers get no policy for mail that fails SPF or DKIM checks.',
    };
  }
  const value = record.slice(0, VALUE_CHARS);
  const p = /(?:^|;)\s*p\s*=\s*(\w+)/i.exec(record)?.[1]?.toLowerCase();
  if (p === 'reject' || p === 'quarantine') {
    return {
      status: 'pass',
      policy: p,
      value,
      reason:
        p === 'reject'
          ? 'Mail that fails the checks should be rejected.'
          : 'Mail that fails the checks should go to spam.',
    };
  }
  if (p === 'none') {
    return {
      status: 'weak',
      policy: 'none',
      value,
      reason: 'p=none only asks for reports; failing mail is still delivered.',
    };
  }
  return { status: 'weak', policy: null, value, reason: 'No valid policy (p=) in the record.' };
}

/** third-party-web category to the report's categories (docs/scoring.md). */
export const CATEGORY_OF: Readonly<Record<string, ThirdPartyCategory>> = {
  ad: 'advertising',
  analytics: 'analytics',
  social: 'social',
  'customer-success': 'customer success',
  cdn: 'cdn',
  hosting: 'hosting',
};

export const categoryOf = (category: string | null | undefined): ThirdPartyCategory =>
  (category ? CATEGORY_OF[category] : undefined) ?? 'other';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The privacy map title, built from the counts (H2). */
export function privacyMapTitle(total: number, located: number, cdn: number): string {
  if (total === 0) return 'No third-party hosts were contacted.';
  const parts = [`Located ${located} of ${plural(total, 'third-party host', 'third-party hosts')}`];
  if (cdn > 0) {
    parts.push(
      cdn === 1
        ? '1 is served through a CDN whose server location cannot be known'
        : `${cdn} are served through CDNs whose server location cannot be known`,
    );
  }
  const other = total - located - cdn;
  if (other > 0) parts.push(`${other} could not be placed`);
  return `${parts.join('; ')}.`;
}

export function blockedMessage(count: number): string | null {
  if (count === 0) return null;
  return `${plural(count, 'request was', 'requests were')} blocked by the scanner's safety rules.`;
}

const MAX_COMPANIES = 100;
const MAX_HOSTS_PER_COMPANY = 20;
const MAX_MAP_HOSTS = 150;
const MAX_COOKIES = 100;
const MAX_MIXED = 50;

export function securitySection(input: SecurityInput): SecuritySection {
  const headers = headerMap(input.headers);
  const pageIsHttps = new URL(input.finalUrl).protocol === 'https:';
  const capture = input.capture;
  const notLoaded = input.captureMissingReason ?? 'The page could not be loaded in the browser.';

  // Certificate.
  let certificate: SecuritySection['https']['certificate'] = null;
  let problem: string | null = null;
  let httpsMissing: string | null = null;
  if (input.tls?.ok === true) {
    const t = input.tls.facts;
    problem = certificateProblem(t);
    certificate = {
      valid: problem === null,
      problem,
      protocol: t.protocol,
      cipher: t.cipher,
      issuer: t.issuer?.slice(0, 200) ?? null,
      subject: t.subject?.slice(0, 200) ?? null,
      altNames: t.altNames.slice(0, 20).map((n) => n.slice(0, 200)),
      validFrom: t.validFrom,
      validTo: t.validTo,
      daysToExpiry: t.daysToExpiry,
    };
  } else if (input.tls?.ok === false) {
    httpsMissing = `The certificate could not be read: ${input.tls.reason}`.slice(0, 200);
  } else if (!pageIsHttps) {
    httpsMissing = 'The page is served over plain HTTP.';
  }

  // Headers.
  const hstsResult = hsts(headers, pageIsHttps);
  const cspResult = csp(headers);
  const rows = [
    hstsResult.row,
    cspResult.row,
    noSniff(headers),
    frameOptions(headers, cspResult.frameAncestors),
    referrerPolicy(headers),
    permissionsPolicy(headers),
    openerPolicy(headers),
  ];
  const status = (name: string) => rows.find((r) => r.name === name)?.status;

  // Cookies, mixed content and third parties come from the recording.
  const party = partyOf(capture?.finalUrl ?? input.finalUrl);
  let cookies: SecuritySection['cookies'] = {
    count: null,
    firstParty: null,
    thirdParty: null,
    list: [],
    missingReason: notLoaded,
  };
  let mixed: SecuritySection['mixedContent'] = { count: null, urls: [], missingReason: notLoaded };
  let thirdParties: SecuritySection['thirdParties'] = { companies: [], missingReason: notLoaded };
  let privacyMap: SecuritySection['privacyMap'] = {
    hosts: [],
    total: 0,
    located: 0,
    cdn: 0,
    title: 'Not measured.',
    missingReason: notLoaded,
  };
  let blocked: SecuritySection['blocked'] = { count: null, message: null };
  let trackers: string[] | null = null;
  let secureCookies: boolean | null = null;
  let noMixedContent: boolean | null = null;

  if (capture) {
    const list = capture.cookies.map((c) => {
      const domain = c.domain.replace(/^\./, '');
      return {
        name: c.name.slice(0, 100),
        domain: domain.slice(0, 200),
        party: party(`https://${domain}/`) === 'third' ? ('third' as const) : ('first' as const),
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite,
        session: c.expires === -1,
      };
    });
    const first = list.filter((c) => c.party === 'first');
    cookies = {
      count: list.length,
      firstParty: first.length,
      thirdParty: list.length - first.length,
      list: list.slice(0, MAX_COOKIES),
      missingReason: null,
    };
    secureCookies = first.every((c) => c.secure);

    const recordedHttps = new URL(capture.finalUrl).protocol === 'https:';
    const insecure = [
      ...new Set(
        capture.requests
          .filter((r) => r.url !== capture.finalUrl && /^http:/i.test(r.url))
          .map((r) => r.url.split(/[?#]/)[0] as string),
      ),
    ];
    mixed = recordedHttps
      ? {
          count: insecure.length,
          urls: insecure.slice(0, MAX_MIXED).map((u) => u.slice(0, 300)),
          missingReason: null,
        }
      : {
          count: null,
          urls: [],
          missingReason: 'The page is served over plain HTTP, so all of it is insecure.',
        };
    noMixedContent = recordedHttps && insecure.length === 0;

    const companies = new Map<
      string,
      { category: ThirdPartyCategory; hosts: Set<string>; requests: number }
    >();
    const hostInfo = new Map<string, { company: string; ip: string | null }>();
    for (const r of capture.requests) {
      if (party(r.url) !== 'third') continue;
      const entity = getEntity(r.url);
      const host = new URL(r.url).hostname;
      const name = (entity?.name ?? siteOf(r.url) ?? host).slice(0, 80);
      const company = companies.get(name) ?? {
        category: categoryOf(entity?.category),
        hosts: new Set(),
        requests: 0,
      };
      company.hosts.add(host);
      company.requests += 1;
      companies.set(name, company);
      const known = hostInfo.get(host);
      if (!known) hostInfo.set(host, { company: name, ip: r.remoteIp });
      else if (known.ip === null && r.remoteIp !== null) known.ip = r.remoteIp;
    }
    thirdParties = {
      companies: [...companies.entries()]
        .map(([name, c]) => ({
          name,
          category: c.category,
          hosts: [...c.hosts]
            .sort()
            .slice(0, MAX_HOSTS_PER_COMPANY)
            .map((h) => h.slice(0, 200)),
          requests: c.requests,
        }))
        .sort((a, b) => b.requests - a.requests || a.name.localeCompare(b.name))
        .slice(0, MAX_COMPANIES),
      missingReason: null,
    };
    const counted = new Set<string>(PRIVACY_TRACKER_CATEGORIES);
    trackers = [...companies.entries()].filter(([, c]) => counted.has(c.category)).map(([n]) => n);

    const hosts = [...hostInfo.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([host, h]) => {
        const info = h.ip === null ? null : input.lookup(h.ip);
        return {
          host: host.slice(0, 200),
          company: h.company,
          ip: h.ip,
          edge: info?.edge ?? ('unknown' as const),
          cdn: info?.cdn?.slice(0, 80) ?? null,
          asn: info?.asn ?? null,
          organization: info?.organization?.slice(0, 200) ?? null,
          // H2: never a location for a CDN edge.
          location: info?.edge === 'origin-host' ? info.location : null,
        };
      });
    const located = hosts.filter(
      (h) => h.location !== null && h.location.latitude !== null && h.location.longitude !== null,
    ).length;
    const cdn = hosts.filter((h) => h.edge === 'cdn').length;
    privacyMap = {
      hosts: hosts.slice(0, MAX_MAP_HOSTS),
      total: hosts.length,
      located,
      cdn,
      title: privacyMapTitle(hosts.length, located, cdn),
      missingReason: null,
    };
    const count = capture.egress.blocked + capture.egress.blockedInBrowser;
    blocked = { count, message: blockedMessage(count) };
  }

  const checks: SecurityChecks = {
    https: !pageIsHttps
      ? false
      : certificate === null
        ? null
        : !certificate.valid
          ? false
          : input.httpRedirect === null
            ? null
            : input.httpRedirect !== 'no_redirect',
    hsts: hstsResult.pass,
    csp: cspResult.present,
    cspScriptsStrict: cspResult.present && cspResult.scriptsStrict,
    noSniff: status('X-Content-Type-Options') === 'pass',
    clickjacking: status('X-Frame-Options') === 'pass',
    referrerPolicy: status('Referrer-Policy') === 'pass',
    secureCookies,
    noMixedContent,
  };
  const security = securityGrade(checks, problem);
  const privacy = privacyGrade(trackers);

  return {
    schemaVersion: 1,
    https: {
      pageIsHttps,
      certificate,
      httpRedirect: input.httpRedirect,
      missingReason: httpsMissing,
    },
    headers: rows,
    cookies,
    mixedContent: mixed,
    email: input.dns
      ? { spf: spf(input.dns.txt), dmarc: dmarc(input.dns.dmarc), missingReason: null }
      : { spf: null, dmarc: null, missingReason: 'The DNS records could not be read.' },
    thirdParties,
    privacyMap,
    blocked,
    grades: {
      security: {
        grade: security.grade,
        points: security.points,
        outOf: security.outOf,
        explanation: security.explanation,
      },
      privacy,
    },
  };
}
