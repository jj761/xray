import { detect, stripQuery, type RuleSet, type SignalSnapshot } from '@xray/detect';
import type { CapturedDnsRecord, RawCapture, TechSection } from '@xray/shared';

// The Tech section (PLAN.md section 11): the recording pass becomes the engine's input, and the
// engine's result becomes the section. Kept as two steps so the benchmark can store the input
// (the snapshot) and score the engine offline on exactly what a live scan would see.

/** Most request URLs kept in a snapshot; plenty for detection, keeps benchmark files small. */
export const SNAPSHOT_MAX_URLS = 500;

const absolute = (src: string, base: string): string => {
  try {
    return new URL(src, base).href;
  } catch {
    return src;
  }
};

/**
 * DNS records as the rules need them. A TXT record of the form name=token (domain verification
 * for some service) keeps only its name: the service is the signal, the token is not needed.
 * SPF records stay whole, since their include: hosts name the mail providers.
 */
export function dnsForSnapshot(records: CapturedDnsRecord[]): SignalSnapshot['dns'] {
  const out: SignalSnapshot['dns'] = [];
  const seen = new Set<string>();
  for (const r of records) {
    let value = r.value;
    if (r.type === 'TXT' && !/^v=spf1\b/i.test(value)) {
      const m = /^([\w.-]+?)[=:]/.exec(value);
      if (!m) continue;
      value = m[1]!.toLowerCase();
    }
    const key = `${r.type} ${value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type: r.type, value });
  }
  return out;
}

/** The engine's input from a recording. Cookie values, queries and fragments are left out. */
export function snapshotFromCapture(capture: RawCapture, dns: CapturedDnsRecord[]): SignalSnapshot {
  const cookies = new Set<string>(capture.document.setCookieNames);
  for (const c of capture.cookies) cookies.add(c.name);
  for (const r of capture.requests) {
    // set-cookie headers of every response were reduced to cookie names when recorded.
    const names = r.responseHeaders['set-cookie'];
    if (names) for (const n of names.split(/[,\n]/)) if (n.trim()) cookies.add(n.trim());
  }
  const urls = new Set<string>();
  for (const r of capture.requests) {
    if (urls.size >= SNAPSHOT_MAX_URLS) break;
    if (r.url.startsWith('http')) urls.add(stripQuery(r.url));
  }
  return {
    url: capture.finalUrl,
    headers: { ...capture.document.headers },
    cookies: [...cookies].sort(),
    scriptSrcs: capture.dom.scriptSrcs.map((s) => stripQuery(absolute(s, capture.finalUrl))),
    meta: capture.dom.meta.map((m) => ({ key: m.key.toLowerCase(), content: m.content })),
    requestUrls: [...urls],
    jsGlobals: { ...capture.probe.globals },
    selectors: { ...capture.probe.selectors },
    dns: dnsForSnapshot(dns),
  };
}

/**
 * A snapshot from the quick checks alone, for when the browser did not record the page:
 * response headers, cookie names from Set-Cookie, and DNS. Detection is then partial.
 */
export function snapshotFromHeaders(
  finalUrl: string,
  headers: Record<string, string>,
  setCookieNames: string[],
  dns: CapturedDnsRecord[],
): SignalSnapshot {
  return {
    url: finalUrl,
    headers: { ...headers },
    cookies: [...new Set(setCookieNames)].sort(),
    scriptSrcs: [],
    meta: [],
    requestUrls: [],
    jsGlobals: {},
    selectors: {},
    dns: dnsForSnapshot(dns),
  };
}

export function buildTech(
  snapshot: SignalSnapshot,
  rules: RuleSet & { version: string; count: number },
  basis: { kind: 'page' } | { kind: 'headers_only'; missingReason: string } = { kind: 'page' },
): TechSection {
  return {
    basis: basis.kind,
    missingReason: basis.kind === 'page' ? null : basis.missingReason,
    technologies: detect(snapshot, rules).map((d) => ({
      id: d.id,
      name: d.name,
      category: d.category,
      website: d.website,
      version: d.version,
      confidence: d.confidence,
      evidence: d.evidence.slice(0, 50),
    })),
    rulesetVersion: rules.version,
    ruleCount: rules.count,
  };
}
