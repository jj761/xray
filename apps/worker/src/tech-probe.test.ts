import { CAPTURE_LIMITS } from '@openhood/shared';
import { describe, expect, it } from 'vitest';
import { probeExpression, sanitizeProbe } from './tech-probe.js';

const request = {
  paths: ['React.version', 'jQuery', '__NEXT_DATA__'],
  selectors: ['#__next', '.x'],
};

describe('sanitizeProbe', () => {
  it('keeps requested keys with allowed types only', () => {
    const out = sanitizeProbe(
      {
        globals: {
          'React.version': '18.3.1',
          jQuery: { fn: 1 },
          __NEXT_DATA__: 42,
          'not.requested': 'x',
        },
        selectors: { '#__next': true, '.x': 'yes', '#other': true },
      },
      request,
    );
    expect(out).toEqual({
      globals: { 'React.version': '18.3.1', jQuery: null, __NEXT_DATA__: 42 },
      selectors: { '#__next': true, '.x': false },
    });
  });

  it('turns long strings, NaN and infinities into "exists without a value"', () => {
    const out = sanitizeProbe(
      {
        globals: {
          'React.version': 'x'.repeat(CAPTURE_LIMITS.probeValueChars),
          jQuery: Number.NaN,
          __NEXT_DATA__: Infinity,
        },
      },
      request,
    );
    expect(out.globals).toEqual({ 'React.version': null, jQuery: null, __NEXT_DATA__: null });
  });

  it('ignores inherited keys and junk answers', () => {
    expect(sanitizeProbe({ globals: Object.create({ jQuery: '1' }) }, request).globals).toEqual({});
    expect(sanitizeProbe('nope', request)).toEqual({ globals: {}, selectors: {} });
    expect(sanitizeProbe(null, request)).toEqual({ globals: {}, selectors: {} });
    expect(sanitizeProbe({ globals: 3, selectors: [] }, request)).toEqual({
      globals: {},
      selectors: {},
    });
  });
});

describe('probeExpression', () => {
  it('passes the request as JSON data and caps the list sizes', () => {
    const paths = Array.from({ length: CAPTURE_LIMITS.probePaths + 5 }, (_, i) => `g${i}`);
    const expr = probeExpression({ paths, selectors: ['a[href*="x"]'] });
    const json = expr.slice(expr.lastIndexOf(')(') + 2, -1);
    const input = JSON.parse(json) as { paths: string[]; selectors: string[]; maxChars: number };
    expect(input.paths).toHaveLength(CAPTURE_LIMITS.probePaths);
    expect(input.selectors).toEqual(['a[href*="x"]']);
    expect(input.maxChars).toBe(CAPTURE_LIMITS.probeValueChars);
  });
});
