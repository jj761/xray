import { OverviewSectionSchema } from '@xray/shared';
import { describe, expect, it } from 'vitest';
import { buildOverview, type OverviewInput } from './overview.js';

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

  it('marks everything that needs the browser or the IP database as missing, with a reason', () => {
    const o = buildOverview(base());
    expect(o.page).toEqual({
      transferBytes: null,
      requestCount: null,
      loadMs: null,
      thirdPartyDomains: null,
      missingReason: 'browser_not_run',
    });
    expect(o.hosting).toMatchObject({
      edge: 'unknown',
      asn: null,
      location: null,
      missingReason: 'ip_database_not_loaded',
    });
    expect(o.screenshots).toEqual({ desktop: null, phone: null });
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
