import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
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
});
