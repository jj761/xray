import { describe, expect, it } from 'vitest';
import { privacyGrade } from './privacy.js';
import { SECURITY_POINTS, securityGrade, type SecurityChecks } from './security.js';

const all = (value: boolean | null): SecurityChecks => ({
  https: value,
  hsts: value,
  csp: value,
  cspScriptsStrict: value,
  noSniff: value,
  clickjacking: value,
  referrerPolicy: value,
  secureCookies: value,
  noMixedContent: value,
});

describe('securityGrade', () => {
  it('points add up to 100', () => {
    expect(Object.values(SECURITY_POINTS).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('gives A for every check and names what is missing', () => {
    expect(securityGrade(all(true), null)).toEqual({
      grade: 'A',
      points: 100,
      outOf: 100,
      explanation: 'A: 100 of 100 points.',
    });
    const g = securityGrade(
      { ...all(true), csp: false, cspScriptsStrict: false, referrerPolicy: false },
      null,
    );
    expect(g).toMatchObject({ grade: 'B', points: 75 });
    expect(g.explanation).toBe(
      "B: 75 of 100 points. Missing: CSP, CSP without 'unsafe-inline', Referrer-Policy.",
    );
  });

  it('uses the grade boundaries', () => {
    // https 25 + hsts 15 + csp 15 + nosniff 10 + clickjacking 10 + referrer 5 + cookies 10 = 90
    expect(
      securityGrade({ ...all(true), cspScriptsStrict: false, noMixedContent: false }, null).grade,
    ).toBe('A');
    // 25 + 15 + 10 + 10 + 10 + 5 = 75... without hsts: 50
    expect(
      securityGrade(
        { ...all(false), https: true, noSniff: true, clickjacking: true, referrerPolicy: true },
        null,
      ).grade,
    ).toBe('C');
    expect(securityGrade({ ...all(false), https: true, noMixedContent: true }, null)).toMatchObject(
      { grade: 'D', points: 30 },
    );
    expect(securityGrade(all(false), null)).toMatchObject({ grade: 'F', points: 0 });
  });

  it('scales over the measured checks and says what was not measured', () => {
    const g = securityGrade({ ...all(true), secureCookies: null, noMixedContent: null }, null);
    expect(g).toMatchObject({ grade: 'A', points: 85, outOf: 85 });
    expect(g.explanation).toBe(
      'A: 85 of 85 measured points (100 of 100). Not measured: Secure cookies, no mixed content.',
    );
    expect(securityGrade(all(null), null)).toMatchObject({ grade: 'F', outOf: 0 });
  });

  it('gives an automatic F for an invalid certificate', () => {
    const g = securityGrade(all(true), 'expired 3 days ago');
    expect(g.grade).toBe('F');
    expect(g.explanation).toBe(
      'F: the certificate is not valid (expired 3 days ago), which is an automatic F.',
    );
  });
});

describe('privacyGrade', () => {
  const n = (count: number) =>
    Array.from({ length: count }, (_, i) => `Company ${String(i).padStart(2, '0')}`);

  it('grades by the number of tracking companies', () => {
    expect([0, 1, 2, 3, 5, 6, 10, 11].map((c) => privacyGrade(n(c)).grade)).toEqual([
      'A',
      'B',
      'B',
      'C',
      'C',
      'D',
      'D',
      'F',
    ]);
  });

  it('explains with the names', () => {
    expect(privacyGrade([]).explanation).toBe(
      'A: no advertising or analytics companies contacted before any interaction.',
    );
    expect(privacyGrade(['Google Analytics']).explanation).toBe(
      'B: 1 advertising or analytics company contacted before any interaction (Google Analytics).',
    );
    expect(privacyGrade(n(7)).explanation).toContain(
      '(Company 00, Company 01, Company 02, Company 03, Company 04 and 2 more)',
    );
  });

  it('has no grade when nothing was measured', () => {
    expect(privacyGrade(null)).toEqual({
      grade: null,
      trackers: null,
      explanation: 'No grade: the page could not be loaded in the browser.',
    });
  });
});
