import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluate } from './evaluate.js';
import { BENCH_DIR } from './sites.js';

// The dev split score may not drop below the recorded baseline. A rule change that loses a
// detection or adds a false one fails pnpm check. After a deliberate change that moves the
// numbers (new sites, corrected labels), run pnpm bench:detect and update baseline.json with
// the reason in the commit message. The test split is never scored here.

interface Baseline {
  split: 'dev';
  sites: number;
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
}

const baseline = JSON.parse(readFileSync(join(BENCH_DIR, 'baseline.json'), 'utf8')) as Baseline;

describe('detection benchmark baseline', () => {
  const { scored, scores } = evaluate('dev');

  it('scores at least as many dev sites as the baseline', () => {
    expect(scored.length).toBeGreaterThanOrEqual(baseline.sites);
  });

  it('keeps micro precision and recall on dev at or above the baseline', () => {
    expect(scores.micro.precision ?? 0).toBeGreaterThanOrEqual(baseline.precision);
    expect(scores.micro.recall ?? 0).toBeGreaterThanOrEqual(baseline.recall);
  });

  it('adds no false positive or false negative beyond the baseline', () => {
    expect(scores.micro.fp, JSON.stringify(scores.falsePositives)).toBeLessThanOrEqual(baseline.fp);
    expect(scores.micro.fn, JSON.stringify(scores.falseNegatives)).toBeLessThanOrEqual(baseline.fn);
  });
});
