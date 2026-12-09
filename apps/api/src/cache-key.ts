import { createHash } from 'node:crypto';

/**
 * Cache key for a scan (PLAN.md section 10.3): lowercase host, default port removed, no
 * fragment, and a trailing slash on the path ignored, so "https://Example.com/a/" and
 * "https://example.com/a" are the same page. The query string is kept.
 * Expects a URL that already passed URL intake (see parseScanUrl).
 */
export function cacheKeyFor(url: string): string {
  const u = new URL(url);
  const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : '';
  return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
}

/** Short fixed length form used inside Redis keys. */
export const keyHash = (key: string): string =>
  createHash('sha256').update(key).digest('hex').slice(0, 32);
