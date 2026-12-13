import { describe, expect, it } from 'vitest';
import { gradeForScore, poorCruxMetrics, speedGrade } from './speed.js';

describe('gradeForScore', () => {
  it('uses the lower bound of each grade', () => {
    expect([100, 90, 89, 75, 74, 50, 49, 30, 29, 0].map(gradeForScore)).toEqual([
      'A',
      'A',
      'B',
      'B',
      'C',
      'C',
      'D',
      'D',
      'F',
      'F',
    ]);
  });
});

describe('speedGrade', () => {
  it('grades from Lighthouse alone when CrUX has no data', () => {
    expect(speedGrade({ lighthouseScore: 91.6, crux: null })).toEqual({
      grade: 'A',
      explanation: 'A: Lighthouse performance 92 of 100.',
      between: null,
    });
  });

  it('caps at C when a real-user metric is poor (the docs worked example)', () => {
    const g = speedGrade({ lighthouseScore: 82, crux: { lcpMs: 4300, inpMs: 180, cls: 0.05 } });
    expect(g.grade).toBe('C');
    expect(g.explanation).toBe(
      'C: Lighthouse performance 82 of 100. Capped at C: real users see poor LCP.',
    );
  });

  it('keeps a worse grade under the cap and still names the poor metrics', () => {
    const g = speedGrade({ lighthouseScore: 20, crux: { lcpMs: 5000, inpMs: 600, cls: 0.3 } });
    expect(g.grade).toBe('F');
    expect(g.explanation).toBe(
      'F: Lighthouse performance 20 of 100. Real users see poor LCP, INP, CLS.',
    );
  });

  it('treats values at the threshold and missing metrics as not poor', () => {
    expect(poorCruxMetrics({ lcpMs: 4000, inpMs: 500, cls: 0.25 })).toEqual([]);
    expect(poorCruxMetrics({ lcpMs: null, inpMs: null, cls: null })).toEqual([]);
    expect(poorCruxMetrics(undefined)).toEqual([]);
  });

  it('names both grades when the run range crosses a boundary', () => {
    const g = speedGrade({ lighthouseScore: 76, scoreRange: { min: 71, max: 80 } });
    expect(g.grade).toBe('B');
    expect(g.between).toEqual(['B', 'C']);
    expect(g.explanation).toContain('Runs ranged from 71 to 80, between B and C.');
    expect(
      speedGrade({ lighthouseScore: 80, scoreRange: { min: 77, max: 84 } }).between,
    ).toBeNull();
  });

  it('gives no grade when Lighthouse did not finish', () => {
    expect(speedGrade({ lighthouseScore: null })).toEqual({
      grade: null,
      explanation: 'No grade: the Lighthouse run did not finish.',
      between: null,
    });
    expect(speedGrade({ lighthouseScore: Number.NaN }).grade).toBeNull();
  });
});
