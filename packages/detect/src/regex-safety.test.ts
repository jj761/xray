import { describe, expect, it } from 'vitest';
import { isSafePattern } from './regex-safety.js';

const r = String.raw;

describe('isSafePattern', () => {
  it.each([
    r`(a+)+$`,
    r`(\w*)*x`,
    r`(a|aa)+(b+)+`,
    r`^(([a-z])+.)+[A-Z]([a-z])+$`,
    r`(x+x+)+y`,
    r`(a{2,})*`,
    r`(\d+)\1`,
  ])('refuses %s', (p) => {
    expect(isSafePattern(p)).toBe(false);
  });

  it.each([
    r`^Next\.js ?([\d.]+)?`,
    r`/_next/static/`,
    r`^WordPress ?([\d.]+)?`,
    r`jquery[.-]([\d.]+)(?:\.min)?\.js`,
    r`(?:www\.)?googletagmanager\.com/gtm\.js`,
    r`^_ga(_[A-Z0-9]+)?$`,
    r`a{0,1}(b+)?`,
  ])('accepts %s', (p) => {
    expect(isSafePattern(p)).toBe(true);
  });

  it('refuses patterns with too many repetitions and patterns that do not parse', () => {
    expect(isSafePattern('a+'.repeat(26))).toBe(false);
    expect(isSafePattern('a+'.repeat(25))).toBe(true);
    expect(isSafePattern('(')).toBe(false);
  });
});
