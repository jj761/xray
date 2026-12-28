import { SpeedSectionSchema, type LighthouseRun } from '@openhood/shared';
import { sampleCapture } from '@openhood/shared/testing';
import { describe, expect, it } from 'vitest';
import { CRUX_NO_DATA, cruxMissing } from './crux.js';
import { speedFromCapture } from './speed.js';
import { LIGHTHOUSE_NOT_RUN, lighthousePart, speedSection } from './speed-section.js';

const run = (score: number, lcpMs: number | null, tag = 'x'): LighthouseRun => ({
  ok: true,
  score,
  metrics: { fcpMs: 1000, lcpMs, tbtMs: 100, cls: 0.01, speedIndexMs: 2000 },
  opportunities: [
    { id: 'render-blocking-insight', title: tag, savingsMs: 300, savingsBytes: null },
  ],
  durationMs: 15_000,
  lighthouseVersion: '13.8.0',
});
const failed: LighthouseRun = { ok: false, reason: 'timeout', detail: 'x', durationMs: 45_000 };

describe('lighthousePart', () => {
  it('takes medians across runs, the range, and the opportunities of the median run', () => {
    const part = lighthousePart(
      [run(70, 3000, 'a'), failed, run(80, null, 'b'), run(76, 2000, 'c')],
      3,
    );
    expect(part).toMatchObject({
      runsCompleted: 3,
      runsPlanned: 3,
      score: 76,
      range: { min: 70, max: 80 },
      metrics: { fcpMs: 1000, lcpMs: 2500, tbtMs: 100 },
      missingReason: null,
    });
    expect(part.opportunities[0]?.title).toBe('c');
  });

  it('has no range with one run, and says why when no run finished', () => {
    expect(lighthousePart([run(91, 1500)], 1)).toMatchObject({ score: 91, range: null });
    expect(lighthousePart([failed], 1)).toMatchObject({
      runsCompleted: 0,
      score: null,
      metrics: null,
      missingReason: 'Lighthouse did not finish in time.',
    });
    expect(lighthousePart([], 1).missingReason).toBe(LIGHTHOUSE_NOT_RUN);
    expect(lighthousePart([], 1, 'busy').missingReason).toBe('busy');
  });
});

describe('speedSection', () => {
  const parts = speedFromCapture(sampleCapture());

  it('grades from Lighthouse and the real-user cap, and fits the schema', () => {
    const crux = {
      level: 'origin' as const,
      lcp: { p75: 4500, good: 0.4, needsImprovement: 0.3, poor: 0.3 },
      inp: null,
      cls: null,
      fcp: null,
      ttfb: null,
      missingReason: null,
    };
    const result = speedSection(parts, lighthousePart([run(92, 1500)], 1), crux);
    expect(result.status).toBe('ok');
    expect(result.data.grade).toEqual({
      grade: 'C',
      explanation: 'C: Lighthouse performance 92 of 100. Capped at C: real users see poor LCP.',
      between: null,
    });
    expect(SpeedSectionSchema.safeParse(result.data).success).toBe(true);
  });

  it('is partial with no grade when Lighthouse did not finish', () => {
    const result = speedSection(parts, lighthousePart([failed], 1), cruxMissing(CRUX_NO_DATA));
    expect(result.status).toBe('partial');
    expect(result.data.grade.grade).toBeNull();
    expect(SpeedSectionSchema.safeParse(result.data).success).toBe(true);
  });
});
