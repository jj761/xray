import type { LighthouseRun } from '@openhood/shared';
import { describe, expect, it } from 'vitest';
import { spread, summarize, type RunRecord } from './stats.js';

const ok = (score: number): LighthouseRun => ({
  ok: true,
  score,
  metrics: { fcpMs: 1000, lcpMs: score * 10, tbtMs: null, cls: 0.1, speedIndexMs: 2000 },
  opportunities: [],
  durationMs: 1,
  lighthouseVersion: '13.8.0',
});
const rec = (site: string, run: LighthouseRun, round = 1): RunRecord => ({
  site,
  url: `https://${site}/`,
  round,
  startedAt: '2026-12-14T00:00:00Z',
  run,
});
const sitesOf = (...names: string[]) => names.map((site) => ({ site, url: `https://${site}/` }));

describe('spread', () => {
  it('gives median, min, max and the interquartile range', () => {
    expect(spread([50, 40, 60, 45, 70])).toEqual({ median: 50, min: 40, max: 70, iqr: 15 });
    expect(spread([3])).toEqual({ median: 3, min: 3, max: 3, iqr: 0 });
    expect(spread([])).toBeNull();
  });
});

describe('summarize and the decision rule', () => {
  it('uses 1 run when at most 25% of sites vary by more than 10 points', () => {
    const records = [
      ...[80, 82, 79, 85, 81].map((s) => rec('a', ok(s))),
      ...[60, 61, 60, 62, 59].map((s) => rec('b', ok(s))),
      ...[90, 90, 91, 89, 90].map((s) => rec('c', ok(s))),
      ...[40, 55, 45, 50, 41].map((s) => rec('d', ok(s))), // range 15: unstable
    ];
    const s = summarize(records, sitesOf('a', 'b', 'c', 'd'));
    expect(s.countedSites).toBe(4);
    expect(s.unstableSites).toEqual(['d']);
    expect(s.unstableShare).toBe(0.25);
    expect(s.runsPerScan).toBe(1);
    expect(s.typicalRange).toBe(4.5); // ranges 6, 3, 2, 15
    expect(s.sites[1]?.metrics.tbtMs).toBeUndefined();
  });

  it('uses 3 runs when more than 25% of sites vary by more than 10 points', () => {
    const records = [
      ...[80, 92, 79, 85, 81].map((s) => rec('a', ok(s))),
      ...[60, 61, 60, 62, 59].map((s) => rec('b', ok(s))),
      ...[40, 55, 45, 50, 41].map((s) => rec('c', ok(s))),
    ];
    expect(summarize(records, sitesOf('a', 'b', 'c')).runsPerScan).toBe(3);
  });

  it('leaves out sites without 5 finished runs and keeps their failure reasons', () => {
    const records = [
      ...[80, 81, 80, 82, 80].map((s) => rec('a', ok(s))),
      ...[30, 70].map((s) => rec('b', ok(s))),
      rec('b', { ok: false, reason: 'page_failed', detail: 'NO_FCP', durationMs: 1 }),
    ];
    const s = summarize(records, sitesOf('a', 'b', 'c'));
    expect(s.countedSites).toBe(1);
    expect(s.sites[1]).toMatchObject({
      completed: 2,
      counted: false,
      scoreRange: null,
      failures: ['page_failed: NO_FCP'],
    });
    expect(s.sites[2]?.completed).toBe(0);
    expect(s.runsPerScan).toBe(1);
  });
});
