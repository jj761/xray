import { type Grade, GRADES } from './grade.js';

// Speed grade (PLAN.md sections 9.5 and 12.4). The thresholds below are the only place the
// numbers live: docs/scoring.md repeats them in tables, and a test checks that both agree (H1).

/** Lowest Lighthouse performance score (0 to 100) for each grade. Below the last one is F. */
export const SPEED_SCORE_MIN: Readonly<Record<Exclude<Grade, 'F'>, number>> = {
  A: 90,
  B: 75,
  C: 50,
  D: 30,
};

/**
 * Google's "poor" thresholds for real-user Core Web Vitals at the 75th percentile. A value
 * above the threshold is poor.
 */
export const CRUX_POOR_ABOVE = {
  lcpMs: 4000,
  inpMs: 500,
  cls: 0.25,
} as const;

/** Best grade a page can get when any real-user Core Web Vital is poor. */
export const SPEED_CAP_WHEN_CRUX_POOR: Grade = 'C';

export interface SpeedGradeInput {
  /** Median Lighthouse performance score, 0 to 100. Null when Lighthouse did not finish. */
  lighthouseScore: number | null;
  /** Lowest and highest score when more than one run was used. */
  scoreRange?: { min: number; max: number } | null;
  /** Real-user p75 values from CrUX, or null when CrUX has no data. A missing metric is null. */
  crux?: { lcpMs: number | null; inpMs: number | null; cls: number | null } | null;
}

export interface SpeedGrade {
  /** Null when there is no Lighthouse score to grade (H3: missing stays missing). */
  grade: Grade | null;
  /** Shown next to the grade, built from the constants above. */
  explanation: string;
  /** The two grades a run range spans, when it crosses a grade boundary. */
  between: [Grade, Grade] | null;
}

export function gradeForScore(score: number): Grade {
  for (const g of GRADES) {
    if (g === 'F') return 'F';
    if (score >= SPEED_SCORE_MIN[g]) return g;
  }
  return 'F';
}

const worse = (a: Grade, b: Grade): Grade => (GRADES.indexOf(a) >= GRADES.indexOf(b) ? a : b);

/** Names of the real-user metrics that are poor, in a fixed order. */
export function poorCruxMetrics(crux: SpeedGradeInput['crux']): string[] {
  if (!crux) return [];
  const poor: string[] = [];
  if (crux.lcpMs !== null && crux.lcpMs > CRUX_POOR_ABOVE.lcpMs) poor.push('LCP');
  if (crux.inpMs !== null && crux.inpMs > CRUX_POOR_ABOVE.inpMs) poor.push('INP');
  if (crux.cls !== null && crux.cls > CRUX_POOR_ABOVE.cls) poor.push('CLS');
  return poor;
}

export function speedGrade(input: SpeedGradeInput): SpeedGrade {
  const score = input.lighthouseScore;
  if (score === null || !Number.isFinite(score)) {
    return {
      grade: null,
      explanation: 'No grade: the Lighthouse run did not finish.',
      between: null,
    };
  }
  const rounded = Math.round(score);
  const base = gradeForScore(rounded);
  const parts = [`Lighthouse performance ${rounded} of 100.`];

  let between: [Grade, Grade] | null = null;
  const range = input.scoreRange;
  if (range) {
    const high = gradeForScore(Math.round(range.max));
    const low = gradeForScore(Math.round(range.min));
    if (high !== low) {
      between = [high, low];
      parts.push(
        `Runs ranged from ${Math.round(range.min)} to ${Math.round(range.max)}, between ${high} and ${low}.`,
      );
    }
  }

  let grade = base;
  const poor = poorCruxMetrics(input.crux);
  if (poor.length > 0) {
    grade = worse(base, SPEED_CAP_WHEN_CRUX_POOR);
    if (grade !== base) {
      parts.push(`Capped at ${SPEED_CAP_WHEN_CRUX_POOR}: real users see poor ${poor.join(', ')}.`);
    } else {
      parts.push(`Real users see poor ${poor.join(', ')}.`);
    }
  }
  return { grade, explanation: `${grade}: ${parts.join(' ')}`, between };
}
