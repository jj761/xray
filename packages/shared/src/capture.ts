// RawCapture: what the recording pass (stage C) saw, as plain data (PLAN.md section 7.2).
// It is the contract between the worker, which fills it, and the analyzers, which are pure
// functions of it. It never leaves the worker process, so it is a type and not a schema.
//
// Privacy: cookie values and Set-Cookie values are never stored. Headers keep only names for
// set-cookie, and every stored string is truncated.

/** Times in milliseconds relative to the moment navigation started. Null when not reached. */
export interface LoadMilestones {
  domContentLoadedMs: number | null;
  loadMs: number | null;
  /** 500 ms with no request in flight, waited for at most 15 s after load. */
  networkIdleMs: number | null;
  /** True when network idle was not reached before the cap. */
  networkIdleCapped: boolean;
}

/** Phases of one request, in milliseconds relative to its own start. -1 means "not part of it". */
export interface RequestTiming {
  /** Start of the request relative to navigation start. */
  startMs: number;
  dnsMs: number;
  connectMs: number;
  tlsMs: number;
  /** Time to first byte after the request was sent. */
  waitMs: number;
  downloadMs: number;
}

export interface CapturedRequest {
  url: string;
  method: string;
  /** Chrome's resource type: Document, Script, Stylesheet, Image, Font, XHR, Fetch, Media, ... */
  resourceType: string;
  /** What started it: parser, script, preload, other. */
  initiator: string;
  status: number | null;
  mimeType: string | null;
  /** Protocol the server spoke (h2, http/1.1, ...), from the response. */
  protocol: string | null;
  /** Address of the server, from the scan's pinned DNS answers (see remoteIpFor in the worker). */
  remoteIp: string | null;
  /** Bytes over the network, headers included. 0 for a request served from cache. */
  transferBytes: number;
  /** Body bytes after decompression. */
  decodedBytes: number;
  fromCache: boolean;
  /** Set when the request did not complete (blocked, aborted, network error). */
  failure: string | null;
  timing: RequestTiming | null;
  /** Lowercased response header names to values (truncated). set-cookie keeps cookie names only. */
  responseHeaders: Record<string, string>;
}

export interface CoverageEntry {
  url: string;
  totalBytes: number;
  usedBytes: number;
}

export interface CapturedCookie {
  name: string;
  domain: string;
  path: string;
  /** Seconds since the epoch, or -1 for a session cookie. */
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'Strict' | 'Lax' | 'None' | null;
}

export interface DomFacts {
  title: string;
  /** name, property or http-equiv of each meta tag with its content (both truncated). */
  meta: Array<{ key: string; content: string }>;
  scriptSrcs: string[];
  links: Array<{ rel: string; href: string }>;
  /** Count of inline script elements. */
  inlineScripts: number;
}

export interface MessageLog {
  count: number;
  /** First 20 messages, each at most 300 characters. */
  first: string[];
}

export interface MainDocument {
  url: string;
  status: number;
  headers: Record<string, string>;
  /** Names of cookies the document response set. */
  setCookieNames: string[];
  /** Start of the page HTML, for blocked-by-site signatures (challenge scripts often sit past the
   * first few KB). At most 16 KB. */
  textSnippet: string;
}

export interface EgressSummary {
  /** Connection attempts through the proxy, blocked ones included. */
  requests: number;
  blocked: number;
  bytes: number;
  budgetExhausted: boolean;
  /** Blocked attempts with the reason, first 50. */
  blockedSamples: Array<{ host: string; port: number; reason: string }>;
  /** Requests stopped in the browser before reaching the proxy (defense layer 1). */
  blockedInBrowser: number;
}

/**
 * Result of the technology probe (PLAN.md section 11.3): which of the requested JS global paths
 * exist, with the value when it is a string under 100 characters or a finite number (else
 * null), and which requested CSS selectors match. Paths that do not exist are absent.
 */
export interface TechProbe {
  globals: Record<string, string | number | null>;
  selectors: Record<string, boolean>;
}

/** A DNS record of the scanned site, for detection rules (mail and DNS providers). */
export interface CapturedDnsRecord {
  type: 'MX' | 'TXT' | 'CNAME' | 'NS';
  value: string;
}

export interface RawCapture {
  finalUrl: string;
  document: MainDocument;
  milestones: LoadMilestones;
  requests: CapturedRequest[];
  /** True when more requests happened than were kept. */
  requestsTruncated: boolean;
  coverage: { js: CoverageEntry[]; css: CoverageEntry[] };
  console: { errors: MessageLog; pageErrors: MessageLog };
  cookies: CapturedCookie[];
  dom: DomFacts;
  probe: TechProbe;
  egress: EgressSummary;
}

/** Limits that keep a capture small. */
export const CAPTURE_LIMITS = {
  requests: 1000,
  headersPerResponse: 60,
  headerValueChars: 300,
  messages: 20,
  messageChars: 300,
  cookies: 200,
  metaTags: 100,
  scriptSrcs: 200,
  links: 200,
  textSnippetChars: 16_384,
  coverageEntries: 200,
  probePaths: 1000,
  probeSelectors: 500,
  probeValueChars: 100,
} as const;
