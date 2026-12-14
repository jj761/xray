import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PRIVACY_MAX_TRACKERS } from './privacy.js';
import {
  SECURITY_CHECK_LABELS,
  SECURITY_POINTS,
  SECURITY_POINTS_MIN,
  securityGrade,
} from './security.js';
import { CRUX_POOR_ABOVE, SPEED_CAP_WHEN_CRUX_POOR, SPEED_SCORE_MIN } from './speed.js';

// H1: the thresholds in docs/scoring.md are the thresholds in the code.

const doc = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'docs', 'scoring.md'),
  'utf8',
);

/** Rows of the markdown table whose header row starts with the given text. */
function tableRows(headerStart: string): string[][] {
  const lines = doc.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`| ${headerStart}`));
  if (start < 0) throw new Error(`no table starting with "${headerStart}" in docs/scoring.md`);
  const rows: string[][] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    rows.push(
      line
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim()),
    );
  }
  return rows;
}

describe('docs/scoring.md matches the scoring constants', () => {
  it('speed grade score table', () => {
    const rows = tableRows('Grade | Lighthouse performance score');
    const fromDoc = Object.fromEntries(
      rows
        .filter(([, v]) => v?.endsWith('or more'))
        .map(([g, v]) => [g, Number(v?.replace(' or more', ''))]),
    );
    expect(fromDoc).toEqual(SPEED_SCORE_MIN);
    expect(rows.at(-1)).toEqual(['F', `below ${SPEED_SCORE_MIN.D}`]);
  });

  it('real-user poor thresholds and the cap', () => {
    const rows = Object.fromEntries(tableRows('Real-user metric (p75)').map(([m, v]) => [m, v]));
    expect(rows).toEqual({
      LCP: `${CRUX_POOR_ABOVE.lcpMs} ms`,
      INP: `${CRUX_POOR_ABOVE.inpMs} ms`,
      CLS: `${CRUX_POOR_ABOVE.cls}`,
    });
    expect(doc).toContain(`Cap when any of them is poor: **${SPEED_CAP_WHEN_CRUX_POOR}**.`);
  });

  it('security points table', () => {
    const rows = tableRows('Check ');
    expect(rows).toEqual(
      Object.entries(SECURITY_POINTS).map(([check, points]) => [
        SECURITY_CHECK_LABELS[check as keyof typeof SECURITY_POINTS],
        String(points),
      ]),
    );
  });

  it('security grade table', () => {
    const rows = tableRows('Grade | Share of points');
    const fromDoc = Object.fromEntries(
      rows
        .filter(([, v]) => v?.endsWith('or more'))
        .map(([g, v]) => [g, Number(v?.replace(' or more', ''))]),
    );
    expect(fromDoc).toEqual(SECURITY_POINTS_MIN);
    expect(rows.at(-1)).toEqual(['F', `below ${SECURITY_POINTS_MIN.D}`]);
  });

  it('privacy grade table', () => {
    const rows = tableRows('Grade | Advertising or analytics companies');
    const m = PRIVACY_MAX_TRACKERS;
    expect(rows).toEqual([
      ['A', `${m.A}`],
      ['B', `${m.A + 1} to ${m.B}`],
      ['C', `${m.B + 1} to ${m.C}`],
      ['D', `${m.C + 1} to ${m.D}`],
      ['F', `more than ${m.D}`],
    ]);
  });

  it('the security examples are what the code says', () => {
    const example = securityGrade(
      {
        https: true,
        hsts: true,
        csp: false,
        cspScriptsStrict: false,
        noSniff: true,
        clickjacking: true,
        referrerPolicy: false,
        secureCookies: true,
        noMixedContent: true,
      },
      null,
    );
    expect(doc).toContain(`> ${example.explanation}`);
    const unmeasured = securityGrade(
      {
        https: true,
        hsts: true,
        csp: true,
        cspScriptsStrict: true,
        noSniff: true,
        clickjacking: true,
        referrerPolicy: true,
        secureCookies: null,
        noMixedContent: null,
      },
      null,
    );
    expect(doc).toContain(`> ${unmeasured.explanation}`);
  });
});
