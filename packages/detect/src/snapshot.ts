// What the engine looks at (PLAN.md section 11.5, step 2). The live pipeline builds one from
// the recording pass; the benchmark stores one per site. Full HTML is never part of it.

export interface DnsRecord {
  type: 'MX' | 'TXT' | 'CNAME' | 'NS';
  value: string;
}

export interface SignalSnapshot {
  /** Final URL of the page. */
  url: string;
  /** Response headers of the main document, lowercase names. */
  headers: Record<string, string>;
  /** Names of cookies set by the page, from any source. Never values. */
  cookies: string[];
  /** src of every script element in the final DOM. */
  scriptSrcs: string[];
  /** Meta tags: name, property or http-equiv (lowercase) and content. */
  meta: Array<{ key: string; content: string }>;
  /** URL of every request the page made, query and fragment removed. */
  requestUrls: string[];
  /**
   * Result of the JS global probe: for each probed path that exists, its value when it is a
   * string or number under 100 characters, else null. Paths that do not exist are absent.
   */
  jsGlobals: Record<string, string | number | null>;
  /** For each probed CSS selector, whether it matched. */
  selectors: Record<string, boolean>;
  dns: DnsRecord[];
}

/** Removes the query and fragment, which may hold personal data and are not used by rules. */
export function stripQuery(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}
