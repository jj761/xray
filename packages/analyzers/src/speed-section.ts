import { speedGrade } from '@openhood/scoring';
import type { LighthouseRun, SpeedSection } from '@openhood/shared';
import { cruxForGrade, type CruxPart } from './crux.js';
import type { CaptureSpeedParts } from './speed.js';

// Puts the Speed section together (PLAN.md section 9.3): the recording parts, the Lighthouse
// runs and the Chrome UX Report record, plus the grade. Missing parts stay missing (H3).

type OkRun = Extract<LighthouseRun, { ok: true }>;
type LabMetrics = OkRun['metrics'];

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

const LIGHTHOUSE_REASONS: Record<Extract<LighthouseRun, { ok: false }>['reason'], string> = {
  timeout: 'Lighthouse did not finish in time.',
  chrome_failed: 'Lighthouse could not start its browser.',
  page_failed: 'Lighthouse could not load the page.',
  internal_error: 'Lighthouse failed on our side.',
};

/** Shown when the scan could not get a Lighthouse slot in time. */
export const LIGHTHOUSE_QUEUE_TIMEOUT = 'Lighthouse was busy and did not start in time.';
/** Shown when Lighthouse was not run because the browser could not record the page. */
export const LIGHTHOUSE_NOT_RUN = 'Lighthouse was not run because the page could not be loaded.';

/**
 * The lighthouse part from the runs that finished: median score and metrics, the score range
 * when more than one run finished, and the opportunities of the run closest to the median.
 */
export function lighthousePart(
  runs: LighthouseRun[],
  planned: number,
  missingReason: string | null = null,
): SpeedSection['lighthouse'] {
  const ok = runs.filter((r): r is OkRun => r.ok);
  if (ok.length === 0) {
    const failure = runs.find((r) => !r.ok);
    return {
      runsCompleted: 0,
      runsPlanned: planned,
      score: null,
      range: null,
      metrics: null,
      opportunities: [],
      missingReason:
        missingReason ??
        (failure && !failure.ok ? LIGHTHOUSE_REASONS[failure.reason] : LIGHTHOUSE_NOT_RUN),
    };
  }
  const score = median(ok.map((r) => r.score)) as number;
  const metric = (k: keyof LabMetrics) =>
    median(ok.flatMap((r) => (r.metrics[k] === null ? [] : [r.metrics[k] as number])));
  const closest = [...ok].sort(
    (a, b) => Math.abs(a.score - score) - Math.abs(b.score - score),
  )[0] as OkRun;
  const scores = ok.map((r) => r.score);
  return {
    runsCompleted: ok.length,
    runsPlanned: planned,
    score,
    range: ok.length > 1 ? { min: Math.min(...scores), max: Math.max(...scores) } : null,
    metrics: {
      fcpMs: metric('fcpMs'),
      lcpMs: metric('lcpMs'),
      tbtMs: metric('tbtMs'),
      cls: metric('cls'),
      speedIndexMs: metric('speedIndexMs'),
    },
    opportunities: closest.opportunities,
    missingReason: null,
  };
}

export interface SpeedSectionResult {
  status: 'ok' | 'partial';
  data: SpeedSection;
}

/** The whole section, partial when there is no Lighthouse score. */
export function speedSection(
  parts: CaptureSpeedParts,
  lighthouse: SpeedSection['lighthouse'],
  crux: CruxPart,
): SpeedSectionResult {
  const grade = speedGrade({
    lighthouseScore: lighthouse.score,
    scoreRange: lighthouse.range,
    crux: cruxForGrade(crux),
  });
  const data: SpeedSection = {
    schemaVersion: 1,
    lighthouse,
    crux,
    ...parts,
    grade: { grade: grade.grade, explanation: grade.explanation, between: grade.between },
  };
  // A site without real-user data is the normal case for small sites, not a partial result.
  return { status: lighthouse.score === null ? 'partial' : 'ok', data };
}
