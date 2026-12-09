// Sample data for tests in other packages. Imported through '@xray/shared/testing'.
import type { OverviewSection } from './sections.js';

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
    missingReason: 'browser_not_run',
  },
  screenshots: { desktop: null, phone: null },
  robots: { checked: true, wildcardDisallowsPath: false },
};
