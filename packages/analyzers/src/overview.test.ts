import { OverviewSectionSchema } from '@openhood/shared';
import { describe, expect, it } from 'vitest';
import { sampleCapture } from '@openhood/shared/testing';
import { buildOverview, cookieNamesFrom, type OverviewInput } from './overview.js';

const base = (): OverviewInput => ({
  inputUrl: 'http://example.com/',
  fetch: {
    finalUrl: 'https://www.example.com/',
    status: 200,
    headers: { server: 'nginx', 'content-type': 'text/html; charset=utf-8' },
    documentBytes: 4096,
    truncated: false,
    chain: [
      {
        url: 'http://example.com/',
        status: 301,
        ip: '93.184.216.34',
        location: 'https://www.example.com/',
      },
      { url: 'https://www.example.com/', status: 200, ip: '93.184.216.35' },
    ],
  },
  tls: { alpn: 'h2' },
  robots: { checked: true, wildcardDisallowsPath: false },
});

describe('buildOverview', () => {
  it('produces a section that matches the shared schema', () => {
    expect(OverviewSectionSchema.safeParse(buildOverview(base())).success).toBe(true);
  });

  it('keeps the redirect chain with status, address and location per hop', () => {
    const o = buildOverview(base());
    expect(o.redirectChain).toEqual([
      {
        url: 'http://example.com/',
        status: 301,
        ip: '93.184.216.34',
        location: 'https://www.example.com/',
      },
      { url: 'https://www.example.com/', status: 200, ip: '93.184.216.35' },
    ]);
    expect(o.hosting.ip).toBe('93.184.216.35');
  });

  it('reads server and content type', () => {
    const o = buildOverview(base());
    expect(o.http).toMatchObject({
      status: 200,
      server: 'nginx',
      contentType: 'text/html; charset=utf-8',
    });
  });

  it('reports missing server headers as null, not as an empty string', () => {
    const input = base();
    input.fetch.headers = {};
    expect(buildOverview(input).http).toMatchObject({ server: null, contentType: null });
  });

  it.each([
    ['h2', 'h2'],
    ['http/1.1', 'http/1.1'],
    [null, null],
  ])('maps ALPN %s to protocol %s for HTTPS', (alpn, expected) => {
    const input = base();
    input.tls = { alpn };
    expect(buildOverview(input).http.protocol).toBe(expected);
  });

  it('leaves the protocol unknown for HTTPS when the TLS check gave nothing', () => {
    const input = base();
    input.tls = null;
    expect(buildOverview(input).http.protocol).toBeNull();
  });

  it('says http/1.1 for a plain HTTP page', () => {
    const input = base();
    input.fetch.finalUrl = 'http://example.com/';
    input.tls = null;
    expect(buildOverview(input).http.protocol).toBe('http/1.1');
  });

  it.each([
    ['h3=":443"; ma=86400', true],
    ['h2=":443", h3-29=":443"', true],
    ['h2=":443"', false],
    ['clear', false],
  ])('alt-svc %j advertises HTTP/3: %s', (altSvc, expected) => {
    const input = base();
    input.fetch.headers['alt-svc'] = altSvc;
    expect(buildOverview(input).http.h3Advertised).toBe(expected);
  });

  it('uses the first value of a repeated header', () => {
    const input = base();
    input.fetch.headers['server'] = ['first', 'second'];
    expect(buildOverview(input).http.server).toBe('first');
  });

  it('marks page data as pending until the browser has run, and IP data as missing', () => {
    const o = buildOverview(base());
    expect(o.page).toEqual({
      transferBytes: null,
      requestCount: null,
      loadMs: null,
      thirdPartyDomains: null,
      blockedRequests: null,
      missingReason: 'browser_pending',
    });
    expect(o.hosting).toMatchObject({
      edge: 'unknown',
      asn: null,
      location: null,
      missingReason: 'ip_database_not_loaded',
    });
    expect(o.screenshots).toEqual({ desktop: null, phone: null, missingReason: 'browser_pending' });
    expect(o.blockedBySite).toBeNull();
  });

  it('fills hosting from the geo lookups, with a location only off a CDN (H2)', () => {
    const lookup = (edge: 'cdn' | 'origin-host' | 'unknown') => ({
      hasDatabases: true,
      lookup: (ip: string) => ({
        ip,
        edge,
        cdn: edge === 'cdn' ? 'Cloudflare' : null,
        asn: edge === 'unknown' ? null : 64500,
        organization: edge === 'unknown' ? null : 'Example Net',
        location:
          edge === 'origin-host'
            ? { city: 'Mumbai', country: 'IN', latitude: 19.1, longitude: 72.9 }
            : null,
      }),
    });
    expect(buildOverview({ ...base(), geo: lookup('cdn') }).hosting).toEqual({
      ip: '93.184.216.35',
      edge: 'cdn',
      asn: 64500,
      organization: 'Example Net',
      location: null,
      missingReason: null,
    });
    expect(buildOverview({ ...base(), geo: lookup('origin-host') }).hosting).toMatchObject({
      edge: 'origin',
      location: 'Mumbai, IN',
      missingReason: null,
    });
    expect(buildOverview({ ...base(), geo: lookup('unknown') }).hosting).toMatchObject({
      edge: 'unknown',
      missingReason: 'ip_not_in_database',
    });
    const noDb = { ...lookup('unknown'), hasDatabases: false };
    expect(buildOverview({ ...base(), geo: noDb }).hosting.missingReason).toBe(
      'ip_database_not_loaded',
    );
    const noIp = base();
    noIp.fetch.chain = [{ url: noIp.fetch.finalUrl }];
    expect(buildOverview({ ...noIp, geo: lookup('cdn') }).hosting).toMatchObject({
      ip: null,
      missingReason: 'no_address',
    });
  });

  it('fills page numbers and screenshots from a finished recording pass', () => {
    const shots = { desktop: '/d.webp', phone: '/p.webp', missingReason: null };
    const o = buildOverview({
      ...base(),
      browser: { state: 'ok', capture: sampleCapture(), screenshots: shots },
    });
    expect(OverviewSectionSchema.safeParse(o).success).toBe(true);
    expect(o.page).toMatchObject({ requestCount: 6, loadMs: 821, missingReason: null });
    expect(o.screenshots).toEqual(shots);
  });

  it('states why page data is missing when the browser failed', () => {
    const o = buildOverview({ ...base(), browser: { state: 'failed', reason: 'timeout' } });
    expect(o.page.missingReason).toBe('timeout');
    expect(o.page.requestCount).toBeNull();
    expect(o.screenshots.missingReason).toBe('timeout');
  });

  it('reports a bot challenge seen by the browser and withholds page data and screenshots', () => {
    const capture = sampleCapture();
    capture.document = {
      ...capture.document,
      status: 403,
      headers: { server: 'cloudflare', 'cf-mitigated': 'challenge' },
    };
    const o = buildOverview({
      ...base(),
      browser: {
        state: 'ok',
        capture,
        screenshots: { desktop: '/d', phone: '/p', missingReason: null },
      },
    });
    expect(o.blockedBySite).toEqual({
      vendor: 'Cloudflare',
      evidence: '403, header cf-mitigated: challenge',
    });
    expect(o.page.missingReason).toBe('blocked_by_site');
    expect(o.screenshots).toEqual({ desktop: null, phone: null, missingReason: 'blocked_by_site' });
  });

  it('uses the quick check verdict until the browser has an answer', () => {
    const input = base();
    input.fetch.status = 403;
    input.fetch.headers = { 'set-cookie': ['datadome=abc; Path=/'] };
    const o = buildOverview(input);
    expect(o.blockedBySite?.vendor).toBe('DataDome');
    // The browser may still get through, so page data stays pending rather than withheld.
    expect(o.page.missingReason).toBe('browser_pending');
    // If the browser then fails, the quick check verdict stands.
    const failed = buildOverview({ ...input, browser: { state: 'failed', reason: 'timeout' } });
    expect(failed.blockedBySite?.vendor).toBe('DataDome');
    expect(failed.page.missingReason).toBe('blocked_by_site');
  });

  it('trusts the browser over the quick check when the browser got through', () => {
    const input = base();
    input.fetch.status = 403;
    input.fetch.headers = { 'cf-mitigated': 'challenge' };
    const shots = { desktop: '/d', phone: '/p', missingReason: null };
    const o = buildOverview({
      ...input,
      browser: { state: 'ok', capture: sampleCapture(), screenshots: shots },
    });
    expect(o.blockedBySite).toBeNull();
    expect(o.page.missingReason).toBeNull();
  });
  it('passes the robots result through and reports a truncated document', () => {
    const input = base();
    input.robots = { checked: true, wildcardDisallowsPath: true };
    input.fetch.truncated = true;
    const o = buildOverview(input);
    expect(o.robots.wildcardDisallowsPath).toBe(true);
    expect(o.http.documentTruncated).toBe(true);
  });
});

describe('cookieNamesFrom', () => {
  it('keeps names and drops values', () => {
    expect(cookieNamesFrom(['a=1; Path=/', ' b=2', '=nameless'])).toEqual(['a', 'b']);
    expect(cookieNamesFrom('c=3')).toEqual(['c']);
    expect(cookieNamesFrom(undefined)).toEqual([]);
  });
});
