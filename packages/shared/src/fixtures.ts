// Sample data for tests in other packages. Imported through '@openhood/shared/testing'.
import type { CapturedRequest, RawCapture } from './capture.js';
import type { OverviewSection } from './sections.js';

/** One request with sensible defaults; pass only what a test cares about. */
export function sampleRequest(over: Partial<CapturedRequest> = {}): CapturedRequest {
  return {
    url: 'https://www.example.com/',
    method: 'GET',
    resourceType: 'Document',
    initiator: 'other',
    status: 200,
    mimeType: 'text/html',
    protocol: 'h2',
    remoteIp: '93.184.216.34',
    transferBytes: 1000,
    decodedBytes: 3000,
    fromCache: false,
    failure: null,
    timing: { startMs: 0, dnsMs: -1, connectMs: 20, tlsMs: 15, waitMs: 50, downloadMs: 5 },
    responseHeaders: { 'content-type': 'text/html' },
    ...over,
  };
}

/** A small, valid capture of https://www.example.com/ with two third parties. */
export function sampleCapture(over: Partial<RawCapture> = {}): RawCapture {
  return {
    finalUrl: 'https://www.example.com/',
    document: {
      url: 'https://www.example.com/',
      status: 200,
      headers: { 'content-type': 'text/html', server: 'nginx' },
      setCookieNames: ['session'],
      textSnippet: 'Example Domain',
    },
    milestones: {
      domContentLoadedMs: 310.4,
      loadMs: 820.6,
      networkIdleMs: 1400,
      networkIdleCapped: false,
    },
    requests: [
      sampleRequest(),
      sampleRequest({
        url: 'https://static.example.com/app.js',
        resourceType: 'Script',
        transferBytes: 20_000,
      }),
      sampleRequest({
        url: 'https://www.googletagmanager.com/gtag/js',
        resourceType: 'Script',
        transferBytes: 50_000,
      }),
      sampleRequest({
        url: 'https://fonts.gstatic.com/s/a.woff2',
        resourceType: 'Font',
        transferBytes: 9_000,
      }),
      sampleRequest({
        url: 'https://fonts.gstatic.com/s/b.woff2',
        resourceType: 'Font',
        transferBytes: 0,
        fromCache: true,
      }),
      sampleRequest({ url: 'data:image/png;base64,AAAA', resourceType: 'Image', transferBytes: 0 }),
    ],
    requestsTruncated: false,
    coverage: { js: [], css: [] },
    console: { errors: { count: 0, first: [] }, pageErrors: { count: 0, first: [] } },
    cookies: [],
    dom: { title: 'Example Domain', meta: [], scriptSrcs: [], links: [], inlineScripts: 0 },
    probe: { globals: {}, selectors: {} },
    egress: {
      requests: 5,
      blocked: 1,
      bytes: 80_000,
      budgetExhausted: false,
      blockedSamples: [{ host: '10.0.0.1', port: 80, reason: 'blocked_address' }],
      blockedInBrowser: 2,
    },
    ...over,
  };
}

export const sampleOverview: OverviewSection = {
  schemaVersion: 1,
  inputUrl: 'https://example.com/',
  finalUrl: 'https://example.com/',
  redirectChain: [{ url: 'https://example.com/', status: 200, ip: '93.184.216.34' }],
  http: {
    status: 200,
    protocol: 'h2',
    h3Advertised: false,
    server: 'nginx',
    contentType: 'text/html',
    documentBytes: 1000,
    documentTruncated: false,
  },
  hosting: {
    ip: '93.184.216.34',
    edge: 'unknown',
    asn: null,
    organization: null,
    location: null,
    missingReason: 'ip_database_not_loaded',
  },
  page: {
    transferBytes: null,
    requestCount: null,
    loadMs: null,
    thirdPartyDomains: null,
    blockedRequests: null,
    missingReason: 'browser_not_run',
  },
  screenshots: { desktop: null, phone: null, missingReason: 'browser_not_run' },
  blockedBySite: null,
  robots: { checked: true, wildcardDisallowsPath: false },
};
