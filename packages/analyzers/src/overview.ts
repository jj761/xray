import type { Hop, OverviewSection } from '@xray/shared';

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
  };
  /** Result of the TLS check for the final host, or null for plain HTTP or a failed check. */
  tls: { alpn: string | null } | null;
  robots: { checked: boolean; wildcardDisallowsPath: boolean };
}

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

/**
 * Overview section from quick-check data (PLAN.md section 12.1). Fields that need the browser
 * (page weight, request count, load time, third party count, screenshots) or the IP database
 * (ASN, organization, location, CDN) are null with a stated reason until those stages exist.
 */
export function buildOverview(input: OverviewInput): OverviewSection {
  const { fetch } = input;
  const redirectChain: Hop[] = fetch.chain.map((h) => ({
    url: h.url,
    ...(h.status !== undefined ? { status: h.status } : {}),
    ...(h.ip !== undefined ? { ip: h.ip } : {}),
    ...(h.location !== undefined ? { location: h.location } : {}),
  }));
  const finalIp = [...fetch.chain].reverse().find((h) => h.ip !== undefined)?.ip ?? null;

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
    hosting: {
      ip: finalIp,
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
    robots: input.robots,
  };
}
