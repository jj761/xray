import { err, ok, type Result } from './result.js';

// URL intake (PLAN.md section 6.1). The same checks run on the URL the user types and on
// every redirect target, so there is one definition of "an address we are willing to scan".

export type RejectReason =
  | 'too_long'
  | 'invalid_characters'
  | 'invalid_url'
  | 'bad_scheme'
  | 'credentials'
  | 'bad_port'
  | 'ip_literal'
  | 'bad_hostname'
  | 'denylisted';

export interface ScanTarget {
  /** Normalized absolute URL without the fragment. */
  url: string;
  protocol: 'http:' | 'https:';
  /** Lowercase, without a trailing dot. */
  hostname: string;
  port: number;
}

export interface ParseOptions {
  /** Registrable or full domains the operator refuses to scan (matches subdomains too). */
  denylist?: ReadonlySet<string> | undefined;
  /** Extra ports to accept. Only the test policy and bench policy use this. */
  extraAllowedPorts?: readonly number[] | undefined;
}

export const MAX_URL_LENGTH = 2048;
export const ALLOWED_PORTS: readonly number[] = [80, 443, 8080, 8443];

// Hostname suffixes that are never public websites.
const BANNED_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.lan'];

const HAS_SCHEME_WITH_SLASHES = /^[a-z][a-z0-9+.-]*:\/\//i;
// Schemes that have no "//" but must still be recognised as schemes and rejected.
const OPAQUE_SCHEMES =
  /^(javascript|data|file|mailto|blob|about|view-source|tel|ws|wss|ftp|gopher):/i;
// eslint-disable-next-line no-control-regex
const FORBIDDEN_CHARS = /[\u0000- \u007f-\u009f]/;

export type HostCheck = { ok: true } | { ok: false; reason: RejectReason };

/** Hostname rules (section 6.1 step 8). Expects a lowercase name without a trailing dot. */
export function checkHostname(hostname: string, denylist?: ReadonlySet<string>): HostCheck {
  if (!hostname.includes('.')) return { ok: false, reason: 'bad_hostname' };
  if (hostname === 'localhost' || hostname === 'metadata.google.internal') {
    return { ok: false, reason: 'bad_hostname' };
  }
  if (BANNED_SUFFIXES.some((s) => hostname.endsWith(s))) {
    return { ok: false, reason: 'bad_hostname' };
  }
  if (denylist) {
    const labels = hostname.split('.');
    for (let i = 0; i < labels.length; i++) {
      if (denylist.has(labels.slice(i).join('.'))) return { ok: false, reason: 'denylisted' };
    }
  }
  return { ok: true };
}

/** Port rules (section 6.1 step 6). */
export function isAllowedPort(port: number, extra?: readonly number[]): boolean {
  return ALLOWED_PORTS.includes(port) || (extra?.includes(port) ?? false);
}

/** True for dotted IPv4 and bracketed IPv6 hosts, as produced by the WHATWG URL parser. */
export function isIpLiteralHost(hostname: string): boolean {
  return hostname.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(hostname);
}

export function parseScanUrl(
  input: string,
  options: ParseOptions = {},
): Result<ScanTarget, RejectReason> {
  // 1. Trim, cap the length, reject control characters and whitespace inside.
  const trimmed = input.trim();
  if (trimmed.length > MAX_URL_LENGTH) return err('too_long');
  if (trimmed === '' || FORBIDDEN_CHARS.test(trimmed)) return err('invalid_characters');

  // 2. No scheme means https. "localhost:8080" and "example.com:8080" look like schemes to a
  // naive check, so only "scheme://" and a list of known opaque schemes count as schemes.
  const hasScheme = HAS_SCHEME_WITH_SLASHES.test(trimmed) || OPAQUE_SCHEMES.test(trimmed);
  const withScheme = hasScheme ? trimmed : `https://${trimmed}`;

  // 3. The WHATWG parser normalizes http://2130706433, http://0x7f.1 and http://0177.0.0.1
  // to dotted IPv4, which step 7 then rejects.
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return err('invalid_url');
  }

  // 4. Only http and https.
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return err('bad_scheme');

  // 5. No credentials in the URL.
  if (url.username !== '' || url.password !== '') return err('credentials');

  // 6. Port allowlist. An empty port means the scheme default.
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port);
  if (!isAllowedPort(port, options.extraAllowedPorts)) return err('bad_port');

  // 7. Public websites have names. Rejecting IP literals removes a whole class of encoding tricks.
  const rawHost = url.hostname.toLowerCase();
  if (isIpLiteralHost(rawHost)) return err('ip_literal');

  // 8. Hostname rules. A single trailing dot is the same name, so normalize it away first.
  const hostname = rawHost.endsWith('.') ? rawHost.slice(0, -1) : rawHost;
  if (hostname === '' || hostname.endsWith('.')) return err('bad_hostname');
  const hostCheck = checkHostname(hostname, options.denylist);
  if (!hostCheck.ok) return err(hostCheck.reason);
  url.hostname = hostname;

  // 9. Drop the fragment. The query string stays (some sites need it).
  url.hash = '';

  return ok({ url: url.href, protocol: url.protocol, hostname, port });
}
