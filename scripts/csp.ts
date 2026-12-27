import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Builds the Content-Security-Policy for the production site from the built pages. The landing
// page has a few small inline scripts; instead of allowing every inline script ('unsafe-inline',
// which our own scanner marks as weak), each one is allowed by the hash of its text. Run after
// vite build, in the proxy image build: tsx scripts/csp.ts <dist dir> <output file>

const INLINE_SCRIPT = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;

/** The base64 SHA-256 sources for every inline script in the given pages, sorted, no repeats. */
export function inlineScriptHashes(pages: string[]): string[] {
  const hashes = new Set<string>();
  for (const html of pages) {
    for (const match of html.matchAll(INLINE_SCRIPT)) {
      const body = match[1] ?? '';
      if (body.trim() === '') continue;
      hashes.add(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
    }
  }
  return [...hashes].sort();
}

/** The whole policy. Style attributes stay allowed: the scanner grades scripts, not styles. */
export function contentSecurityPolicy(pages: string[]): string {
  return [
    "default-src 'self'",
    ["script-src 'self'", ...inlineScriptHashes(pages)].join(' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [dist, out] = process.argv.slice(2);
  if (!dist || !out) throw new Error('usage: tsx scripts/csp.ts <dist dir> <output file>');
  const pages = readdirSync(dist)
    .filter((f) => f.endsWith('.html'))
    .map((f) => readFileSync(join(dist, f), 'utf8'));
  if (pages.length === 0) throw new Error(`no html files in ${dist}`);
  writeFileSync(out, `${contentSecurityPolicy(pages)}\n`);
  console.log(
    `csp: ${inlineScriptHashes(pages).length} inline script hashes from ${pages.length} pages`,
  );
}
