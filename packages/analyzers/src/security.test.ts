import type { IpInfo } from '@openhood/geo';
import { type CapturedRequest, type RawCapture, SecuritySectionSchema } from '@openhood/shared';
import { sampleCapture, sampleRequest } from '@openhood/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  blockedMessage,
  categoryOf,
  certificateProblem,
  privacyMapTitle,
  securitySection,
  type SecurityInput,
  type TlsFacts,
} from './security.js';

const goodTls: TlsFacts = {
  protocol: 'TLSv1.3',
  cipher: 'TLS_AES_128_GCM_SHA256',
  chainVerified: true,
  chainError: null,
  hostnameMatches: true,
  subject: 'example.com',
  issuer: "Let's Encrypt",
  altNames: ['example.com', 'www.example.com'],
  validFrom: '2026-11-01T00:00:00.000Z',
  validTo: '2027-01-30T00:00:00.000Z',
  daysToExpiry: 47,
};

const strongHeaders = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'content-security-policy': "default-src 'self'; script-src 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=()',
  'cross-origin-opener-policy': 'same-origin',
};

const request = (url: string, remoteIp: string | null = null): CapturedRequest => ({
  ...sampleRequest(),
  url,
  remoteIp,
});

function capture(over: Partial<RawCapture> = {}): RawCapture {
  return {
    ...sampleCapture(),
    finalUrl: 'https://www.example.com/',
    requests: [request('https://www.example.com/', '93.184.216.34')],
    cookies: [],
    egress: {
      requests: 1,
      blocked: 0,
      bytes: 0,
      budgetExhausted: false,
      blockedSamples: [],
      blockedInBrowser: 0,
    },
    ...over,
  };
}

const noGeo = (ip: string): IpInfo => ({
  ip,
  edge: 'unknown',
  cdn: null,
  asn: null,
  organization: null,
  location: null,
});

function input(over: Partial<SecurityInput> = {}): SecurityInput {
  return {
    finalUrl: 'https://www.example.com/',
    headers: strongHeaders,
    tls: { ok: true, facts: goodTls },
    httpRedirect: 'redirects',
    dns: { txt: ['v=spf1 include:_spf.example.net -all'], dmarc: ['v=DMARC1; p=reject'] },
    capture: capture(),
    captureMissingReason: null,
    lookup: noGeo,
    ...over,
  };
}

const header = (s: ReturnType<typeof securitySection>, name: string) =>
  s.headers.find((h) => h.name === name);

describe('securitySection', () => {
  it('passes every check on a well configured site and matches the schema', () => {
    const s = securitySection(input());
    expect(SecuritySectionSchema.parse(s)).toEqual(s);
    expect(s.headers.map((h) => [h.name, h.status])).toEqual([
      ['Strict-Transport-Security', 'pass'],
      ['Content-Security-Policy', 'pass'],
      ['X-Content-Type-Options', 'pass'],
      ['X-Frame-Options', 'pass'],
      ['Referrer-Policy', 'pass'],
      ['Permissions-Policy', 'pass'],
      ['Cross-Origin-Opener-Policy', 'pass'],
    ]);
    expect(s.grades.security).toEqual({
      grade: 'A',
      points: 100,
      outOf: 100,
      explanation: 'A: 100 of 100 points.',
    });
    expect(s.grades.privacy.grade).toBe('A');
    expect(s.https.certificate).toMatchObject({ valid: true, problem: null, daysToExpiry: 47 });
    expect(s.email.spf).toMatchObject({ status: 'pass', all: '-all' });
    expect(s.email.dmarc).toMatchObject({ status: 'pass', policy: 'reject' });
    expect(header(s, 'Strict-Transport-Security')?.reason).toBe(
      'HTTPS only for 365 days, subdomains included.',
    );
    expect(s.blocked).toEqual({ count: 0, message: null });
  });

  it('reports missing headers with reasons and loses their points', () => {
    const s = securitySection(input({ headers: {} }));
    expect(s.headers.every((h) => h.status === 'missing' && h.value === null)).toBe(true);
    expect(s.grades.security).toMatchObject({ grade: 'D', points: 40 });
    expect(s.grades.security.explanation).toBe(
      "D: 40 of 100 points. Missing: HSTS, CSP, CSP without 'unsafe-inline', nosniff, clickjacking protection, Referrer-Policy.",
    );
  });

  it('reads HSTS max-age and headers sent more than once', () => {
    const weak = securitySection(
      input({ headers: { 'strict-transport-security': 'max-age=86400' } }),
    );
    expect(header(weak, 'Strict-Transport-Security')).toMatchObject({
      status: 'weak',
      reason: 'max-age is 1 days; at least 180 days is recommended.',
    });
    const noAge = securitySection(
      input({ headers: { 'strict-transport-security': 'includeSubDomains' } }),
    );
    expect(header(noAge, 'Strict-Transport-Security')?.status).toBe('weak');
    const twice = securitySection(
      input({ headers: { 'x-content-type-options': ['nosniff', 'nosniff'] } }),
    );
    expect(header(twice, 'X-Content-Type-Options')?.status).toBe('weak');
    const upper = securitySection(input({ headers: { 'X-Content-Type-Options': ' NoSniff ' } }));
    expect(header(upper, 'X-Content-Type-Options')?.status).toBe('pass');
  });

  it('reads Content-Security-Policy script rules', () => {
    const csp = (value: string, extra: Record<string, string> = {}) =>
      securitySection(input({ headers: { 'content-security-policy': value, ...extra } }));
    const inline = csp("script-src 'self' 'unsafe-inline'");
    expect(header(inline, 'Content-Security-Policy')?.status).toBe('weak');
    expect(inline.grades.security.explanation).toContain("CSP without 'unsafe-inline'");
    expect(
      header(csp("script-src 'unsafe-inline' 'nonce-abc'"), 'Content-Security-Policy')?.status,
    ).toBe('pass');
    expect(
      header(
        csp("default-src 'self' 'unsafe-inline'; script-src 'self'"),
        'Content-Security-Policy',
      )?.status,
    ).toBe('pass');
    expect(
      header(csp("default-src 'self' 'unsafe-eval'"), 'Content-Security-Policy')?.reason,
    ).toContain('unsafe-eval');
    const noScripts = csp('upgrade-insecure-requests');
    expect(header(noScripts, 'Content-Security-Policy')?.reason).toBe(
      'Sent, but it has no script-src or default-src, so scripts are not limited.',
    );
    // HTTPS 25, CSP present 15, Secure cookies 10, no mixed content 5.
    expect(noScripts.grades.security.points).toBe(25 + 15 + 10 + 5);
    // Two policies: a script must pass both, so the strict one is enough.
    expect(
      header(csp("script-src 'unsafe-inline', script-src 'self'"), 'Content-Security-Policy')
        ?.status,
    ).toBe('pass');
    const reportOnly = securitySection(
      input({ headers: { 'content-security-policy-report-only': "default-src 'self'" } }),
    );
    expect(header(reportOnly, 'Content-Security-Policy')?.reason).toContain('Report-Only');
  });

  it('reads clickjacking protection from X-Frame-Options or frame-ancestors', () => {
    const xfo = (v: string) =>
      header(securitySection(input({ headers: { 'x-frame-options': v } })), 'X-Frame-Options');
    expect(xfo('sameorigin')?.status).toBe('pass');
    expect(xfo('DENY')?.status).toBe('pass');
    expect(xfo('ALLOW-FROM https://a.example')?.status).toBe('weak');
    const fa = securitySection(
      input({ headers: { 'content-security-policy': "frame-ancestors 'self'" } }),
    );
    expect(header(fa, 'X-Frame-Options')).toMatchObject({ status: 'pass', value: null });
  });

  it('reads Referrer-Policy and Cross-Origin-Opener-Policy values', () => {
    const rp = (v: string) =>
      header(securitySection(input({ headers: { 'referrer-policy': v } })), 'Referrer-Policy');
    expect(rp('unsafe-url')?.status).toBe('weak');
    expect(rp('no-referrer-when-downgrade')?.reason).toBe(
      'no-referrer-when-downgrade sends the full address to other sites.',
    );
    expect(rp('unknown-thing')?.reason).toBe('Not a value browsers know.');
    expect(rp('unsafe-url, strict-origin, made-up')?.status).toBe('pass');
    const coop = (v: string) =>
      header(
        securitySection(input({ headers: { 'cross-origin-opener-policy': v } })),
        'Cross-Origin-Opener-Policy',
      );
    expect(coop('same-origin-allow-popups; report-to="x"')?.status).toBe('pass');
    expect(coop('unsafe-none')?.status).toBe('weak');
  });

  it('gives an automatic F for an invalid certificate', () => {
    const s = securitySection(
      input({ tls: { ok: true, facts: { ...goodTls, daysToExpiry: -3 } } }),
    );
    expect(s.https.certificate).toMatchObject({ valid: false, problem: 'expired 3 days ago' });
    expect(s.grades.security.grade).toBe('F');
    expect(s.grades.security.explanation).toBe(
      'F: the certificate is not valid (expired 3 days ago), which is an automatic F.',
    );
    expect(certificateProblem({ ...goodTls, daysToExpiry: -1 })).toBe('expired 1 day ago');
    expect(
      certificateProblem({
        ...goodTls,
        chainVerified: false,
        chainError: 'self-signed certificate',
      }),
    ).toBe('not trusted: self-signed certificate');
    expect(certificateProblem({ ...goodTls, chainVerified: false })).toBe(
      'not trusted: the chain does not verify',
    );
    expect(certificateProblem({ ...goodTls, hostnameMatches: false })).toBe(
      'not issued for this host name',
    );
  });

  it('scores HTTPS from the redirect check', () => {
    expect(securitySection(input({ httpRedirect: 'no_redirect' })).grades.security.points).toBe(75);
    expect(securitySection(input({ httpRedirect: 'not_served' })).grades.security.points).toBe(100);
    const unchecked = securitySection(input({ httpRedirect: null }));
    expect(unchecked.grades.security).toMatchObject({ points: 75, outOf: 75 });
    const tlsFailed = securitySection(input({ tls: { ok: false, reason: 'timeout' } }));
    expect(tlsFailed.https).toMatchObject({
      certificate: null,
      missingReason: 'The certificate could not be read: timeout',
    });
    expect(tlsFailed.grades.security.explanation).toContain('Not measured: HTTPS.');
  });

  it('treats a plain HTTP page as failing HTTPS, HSTS and mixed content', () => {
    const s = securitySection(
      input({
        finalUrl: 'http://www.example.com/',
        tls: null,
        httpRedirect: null,
        capture: capture({
          finalUrl: 'http://www.example.com/',
          requests: [request('http://www.example.com/a.js')],
        }),
      }),
    );
    expect(s.https).toMatchObject({
      pageIsHttps: false,
      missingReason: 'The page is served over plain HTTP.',
    });
    expect(header(s, 'Strict-Transport-Security')?.reason).toBe(
      'The page is not on HTTPS, so HSTS cannot apply.',
    );
    expect(s.mixedContent.count).toBeNull();
    expect(s.grades.security.explanation).toContain('Missing: HTTPS, HSTS, no mixed content.');
  });

  it('lists mixed content once per address without the query', () => {
    const s = securitySection(
      input({
        capture: capture({
          requests: [
            request('https://www.example.com/'),
            request('http://img.example.com/a.png?x=1'),
            request('http://img.example.com/a.png?x=2'),
          ],
        }),
      }),
    );
    expect(s.mixedContent).toEqual({
      count: 1,
      urls: ['http://img.example.com/a.png'],
      missingReason: null,
    });
    expect(s.grades.security.points).toBe(95);
  });

  it('splits cookies by party and checks Secure on first-party ones', () => {
    const cookie = (name: string, domain: string, secure: boolean) => ({
      name,
      domain,
      path: '/',
      expires: name === 'sid' ? -1 : 2_000_000_000,
      httpOnly: name === 'sid',
      secure,
      sameSite: null,
    });
    const s = securitySection(
      input({
        capture: capture({
          cookies: [
            cookie('sid', '.example.com', true),
            cookie('_ga', '.example.com', false),
            cookie('IDE', '.doubleclick.net', false),
          ],
        }),
      }),
    );
    expect(s.cookies).toMatchObject({ count: 3, firstParty: 2, thirdParty: 1 });
    expect(s.cookies.list[0]).toEqual({
      name: 'sid',
      domain: 'example.com',
      party: 'first',
      secure: true,
      httpOnly: true,
      sameSite: null,
      session: true,
    });
    expect(s.grades.security.explanation).toContain('Missing: Secure cookies.');
  });

  it('groups third parties by company with categories and counts trackers for privacy', () => {
    const s = securitySection(
      input({
        capture: capture({
          requests: [
            request('https://www.example.com/'),
            request('https://www.google-analytics.com/g/collect', '142.250.1.1'),
            request('https://www.googletagmanager.com/gtag/js', '142.250.1.2'),
            request('https://static.hotjar.com/c/hotjar.js', '203.0.113.5'),
            request('https://script.hotjar.com/modules.js', '203.0.113.6'),
            request('https://cdn.unknown-widgets.example/w.js'),
          ],
        }),
      }),
    );
    const byName = Object.fromEntries(s.thirdParties.companies.map((c) => [c.name, c]));
    expect(byName['Google Analytics']?.category).toBe('analytics');
    expect(byName['Hotjar']).toMatchObject({
      category: 'analytics',
      requests: 2,
      hosts: ['script.hotjar.com', 'static.hotjar.com'],
    });
    expect(byName['Google Tag Manager']?.category).toBe('other');
    expect(byName['unknown-widgets.example']?.category).toBe('other');
    // The worked example in docs/scoring.md.
    expect(s.grades.privacy.explanation).toBe(
      'B: 2 advertising or analytics companies contacted before any interaction (Google Analytics, Hotjar).',
    );
  });

  it('places only non-CDN third-party hosts on the map (H2)', () => {
    const lookup = (ip: string): IpInfo =>
      ip === '104.16.1.1'
        ? // Even if a lookup returned a location for an edge, the section must not show it.
          {
            ip,
            edge: 'cdn',
            cdn: 'Cloudflare',
            asn: 13335,
            organization: 'Cloudflare, Inc.',
            location: { city: 'Newark', country: 'US', latitude: 40.7, longitude: -74.2 },
          }
        : ip === '203.0.113.5'
          ? {
              ip,
              edge: 'origin-host',
              cdn: null,
              asn: 64500,
              organization: 'Example Hosting',
              location: { city: 'Mumbai', country: 'IN', latitude: 19.1, longitude: 72.9 },
            }
          : noGeo(ip);
    const s = securitySection(
      input({
        lookup,
        capture: capture({
          requests: [
            request('https://www.example.com/'),
            request('https://cdnjs.cloudflare.com/a.js', '104.16.1.1'),
            request('https://static.hotjar.com/c/hotjar.js', '203.0.113.5'),
            request('https://w.unknown.example/x', null),
            request('https://w.unknown.example/y', '198.51.100.7'),
          ],
        }),
      }),
    );
    const byHost = Object.fromEntries(s.privacyMap.hosts.map((h) => [h.host, h]));
    expect(byHost['cdnjs.cloudflare.com']).toMatchObject({
      edge: 'cdn',
      cdn: 'Cloudflare',
      location: null,
    });
    expect(byHost['static.hotjar.com']?.location).toEqual({
      city: 'Mumbai',
      country: 'IN',
      latitude: 19.1,
      longitude: 72.9,
    });
    expect(byHost['w.unknown.example']).toMatchObject({
      ip: '198.51.100.7',
      edge: 'unknown',
      location: null,
    });
    expect(s.privacyMap).toMatchObject({ total: 3, located: 1, cdn: 1 });
    expect(s.privacyMap.title).toBe(
      'Located 1 of 3 third-party hosts; 1 is served through a CDN whose server location cannot be known; 1 could not be placed.',
    );
  });

  it('builds the map title from the counts', () => {
    expect(privacyMapTitle(31, 9, 22)).toBe(
      'Located 9 of 31 third-party hosts; 22 are served through CDNs whose server location cannot be known.',
    );
    expect(privacyMapTitle(1, 1, 0)).toBe('Located 1 of 1 third-party host.');
    expect(privacyMapTitle(0, 0, 0)).toBe('No third-party hosts were contacted.');
  });

  it('reports blocked requests only when there were some', () => {
    const s = securitySection(input({ capture: sampleCapture() }));
    expect(s.blocked).toEqual({
      count: 3,
      message: "3 requests were blocked by the scanner's safety rules.",
    });
    expect(blockedMessage(1)).toBe("1 request was blocked by the scanner's safety rules.");
    expect(blockedMessage(0)).toBeNull();
  });

  it('keeps headers and email but says what the browser could not measure', () => {
    const s = securitySection(
      input({ capture: null, captureMissingReason: 'The site blocks automated visitors.' }),
    );
    expect(SecuritySectionSchema.parse(s)).toEqual(s);
    expect(s.cookies).toMatchObject({
      count: null,
      missingReason: 'The site blocks automated visitors.',
    });
    expect(s.mixedContent.count).toBeNull();
    expect(s.thirdParties.missingReason).toBe('The site blocks automated visitors.');
    expect(s.privacyMap).toMatchObject({ total: 0, title: 'Not measured.' });
    expect(s.blocked).toEqual({ count: null, message: null });
    expect(s.grades.security).toMatchObject({ grade: 'A', points: 85, outOf: 85 });
    expect(s.grades.privacy.grade).toBeNull();
    expect(
      securitySection(input({ capture: null, captureMissingReason: null })).cookies.missingReason,
    ).toBe('The page could not be loaded in the browser.');
  });

  it('reads SPF and DMARC records', () => {
    const email = (txt: string[], dmarc: string[] = []) =>
      securitySection(input({ dns: { txt, dmarc } })).email;
    expect(email([]).spf).toMatchObject({ status: 'missing', all: null });
    expect(email(['v=spf1 -all', 'v=spf1 ~all']).spf?.status).toBe('weak');
    expect(email(['v=spf1 mx ~all']).spf).toMatchObject({ status: 'pass', all: '~all' });
    expect(email(['v=spf1 ?all']).spf).toMatchObject({ status: 'weak', all: '?all' });
    expect(email(['v=spf1 all']).spf).toMatchObject({ status: 'weak', all: '+all' });
    expect(email(['v=spf1 redirect=_spf.example.net']).spf).toMatchObject({
      status: 'pass',
      reason: 'Delegated to _spf.example.net.',
    });
    expect(email(['v=spf1 mx']).spf?.status).toBe('weak');
    expect(email(['google-site-verification=x']).spf?.status).toBe('missing');
    expect(email([], ['v=DMARC1; p=quarantine']).dmarc).toMatchObject({
      status: 'pass',
      policy: 'quarantine',
    });
    expect(email([], ['v=DMARC1; p=none; rua=mailto:a@example.com']).dmarc).toMatchObject({
      status: 'weak',
      policy: 'none',
    });
    expect(email([], ['v=DMARC1; rua=mailto:a@example.com']).dmarc).toMatchObject({
      status: 'weak',
      policy: null,
    });
    expect(email([], []).dmarc?.status).toBe('missing');
    expect(securitySection(input({ dns: null })).email).toEqual({
      spf: null,
      dmarc: null,
      missingReason: 'The DNS records could not be read.',
    });
  });

  it('maps third-party-web categories to the report categories', () => {
    expect(categoryOf('ad')).toBe('advertising');
    expect(categoryOf('customer-success')).toBe('customer success');
    expect(categoryOf('tag-manager')).toBe('other');
    expect(categoryOf(null)).toBe('other');
  });
});
