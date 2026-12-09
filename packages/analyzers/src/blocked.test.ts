import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectBlockedBySite, type BlockInput } from './blocked.js';

const dir = new URL('../test/fixtures/blocked/', import.meta.url);
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((file) => ({
    file,
    ...(JSON.parse(readFileSync(new URL(file, dir), 'utf8')) as BlockInput & {
      expect: string | null;
    }),
  }));

describe('detectBlockedBySite fixtures', () => {
  it('has positive and negative fixtures', () => {
    expect(fixtures.filter((f) => f.expect !== null).length).toBeGreaterThanOrEqual(8);
    expect(fixtures.filter((f) => f.expect === null).length).toBeGreaterThanOrEqual(5);
  });

  it.each(fixtures.map((f) => [f.file, f] as const))('%s', (_name, f) => {
    const verdict = detectBlockedBySite(f);
    expect(verdict?.vendor ?? null).toBe(f.expect);
    if (verdict) expect(verdict.evidence).toMatch(new RegExp(`^${f.status}, `));
  });
});

describe('detectBlockedBySite rules', () => {
  const base: BlockInput = { status: 403, headers: {}, cookieNames: [], text: '' };

  it('never reports a status outside 403, 429 and 503, whatever the signature', () => {
    for (const status of [200, 202, 302, 401, 404, 405, 500, 502]) {
      expect(
        detectBlockedBySite({ ...base, status, headers: { 'cf-mitigated': 'challenge' } }),
      ).toBeNull();
    }
  });

  it('does not report a bare 403, 429 or 503', () => {
    for (const status of [403, 429, 503])
      expect(detectBlockedBySite({ ...base, status })).toBeNull();
  });

  it('needs the Cloudflare server header for Cloudflare page text signatures', () => {
    const text = '<title>Just a moment...</title>';
    expect(detectBlockedBySite({ ...base, text })).toBeNull();
    expect(detectBlockedBySite({ ...base, text, headers: { server: 'cloudflare' } })?.vendor).toBe(
      'Cloudflare',
    );
  });

  it('reads header values given as arrays', () => {
    const verdict = detectBlockedBySite({ ...base, headers: { 'cf-mitigated': ['challenge'] } });
    expect(verdict?.evidence).toBe('403, header cf-mitigated: challenge');
  });

  it('only examines the first 16 KB of text', () => {
    const late = 'x'.repeat(16 * 1024) + 'px-captcha';
    expect(detectBlockedBySite({ ...base, text: late })).toBeNull();
    expect(detectBlockedBySite({ ...base, text: 'px-captcha' })?.vendor).toBe('PerimeterX');
  });
});
