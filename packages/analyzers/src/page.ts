import type { RawCapture } from '@openhood/shared';
import { getDomain } from 'tldts';

export interface PageSummary {
  transferBytes: number;
  requestCount: number;
  loadMs: number | null;
  thirdPartyDomains: number;
  blockedRequests: number;
}

/**
 * The registrable domain (eTLD+1) of a URL, or its hostname when it has none (an IP address or
 * a name directly under a public suffix). Used to tell first party from third party.
 */
export function siteOf(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === '') return null;
  return getDomain(host, { allowPrivateDomains: false }) ?? host;
}

/**
 * Page level numbers for the Overview (PLAN.md section 12.1). A request counts once, whether it
 * succeeded or not. Third party here means a different registrable domain than the final page;
 * the entity based merge (one company, several domains) comes with the third-party dataset.
 */
export function summarizePage(capture: RawCapture): PageSummary {
  const pageSite = siteOf(capture.finalUrl);
  const sites = new Set<string>();
  let transferBytes = 0;
  for (const r of capture.requests) {
    transferBytes += r.transferBytes;
    if (!/^https?:/i.test(r.url)) continue;
    const site = siteOf(r.url);
    if (site !== null && site !== pageSite) sites.add(site);
  }
  return {
    transferBytes,
    requestCount: capture.requests.length,
    loadMs: capture.milestones.loadMs === null ? null : Math.round(capture.milestones.loadMs),
    thirdPartyDomains: sites.size,
    blockedRequests: capture.egress.blocked + capture.egress.blockedInBrowser,
  };
}
