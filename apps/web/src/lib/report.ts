// The report as the interface sees it: each section either has its data or a reason it does not.
// The API validated section data against the schemas before storing it, so the casts here are
// to the types those schemas describe.

import type {
  FailReason,
  OverviewSection,
  ReportSections,
  SecuritySection,
  SpeedSection,
  TechSection,
} from '@openhood/shared';

export type Slot<T> =
  | { state: 'waiting' }
  | { state: 'failed'; reason: FailReason }
  | { state: 'ok' | 'partial'; data: T };

export interface ReportView {
  overview: Slot<OverviewSection>;
  tech: Slot<TechSection>;
  speed: Slot<SpeedSection>;
  security: Slot<SecuritySection>;
}

function slot<T>(section: ReportSections[keyof ReportSections]): Slot<T> {
  if (!section) return { state: 'waiting' };
  if (section.status === 'failed' || section.data === undefined) {
    return { state: 'failed', reason: section.reason ?? 'internal_error' };
  }
  return { state: section.status, data: section.data as T };
}

export function viewOf(sections: ReportSections): ReportView {
  return {
    overview: slot<OverviewSection>(sections.overview),
    tech: slot<TechSection>(sections.tech),
    speed: slot<SpeedSection>(sections.speed),
    security: slot<SecuritySection>(sections.security),
  };
}

export function dataOf<T>(s: Slot<T>): T | undefined {
  return s.state === 'ok' || s.state === 'partial' ? s.data : undefined;
}

export type Letter = 'A' | 'B' | 'C' | 'D' | 'F';

/** A graded part of the report: its letter (or none) and the reason, always together. */
export interface GradeLine {
  key: 'privacy' | 'security' | 'speed';
  label: string;
  grade: Letter | null;
  /** One line for the rail and the share card. */
  short: string;
  /** The full explanation from the scoring package. */
  reason: string;
}

/** Drops the "C: " prefix the scoring explanations start with. */
function stripLetter(text: string): string {
  return text.replace(/^[ABCDF]: /, '');
}

export function gradeLines(view: ReportView, failText: (r: FailReason) => string): GradeLine[] {
  const lines: GradeLine[] = [];
  const security = dataOf(view.security);
  const speed = dataOf(view.speed);

  if (security) {
    const p = security.grades.privacy;
    lines.push({
      key: 'privacy',
      label: 'Privacy',
      grade: p.grade,
      short:
        p.trackers === null
          ? 'No grade: third parties could not be recorded'
          : `${p.trackers} ad and analytics compan${p.trackers === 1 ? 'y' : 'ies'} before any click`,
      reason: stripLetter(p.explanation),
    });
    const s = security.grades.security;
    lines.push({
      key: 'security',
      label: 'Security',
      grade: s.grade,
      short: `${s.points} of ${s.outOf} points`,
      reason: stripLetter(s.explanation),
    });
  } else {
    const why =
      view.security.state === 'failed' ? failText(view.security.reason) : 'Not checked yet.';
    lines.push({ key: 'privacy', label: 'Privacy', grade: null, short: 'No grade', reason: why });
    lines.push({ key: 'security', label: 'Security', grade: null, short: 'No grade', reason: why });
  }

  if (speed) {
    lines.push({
      key: 'speed',
      label: 'Speed',
      grade: speed.grade.grade,
      short:
        speed.grade.grade === null
          ? `No grade: ${speed.lighthouse.missingReason === null ? 'no Lighthouse score' : 'Lighthouse did not finish'}`
          : `Lighthouse ${Math.round(speed.lighthouse.score ?? 0)} of 100`,
      reason: stripLetter(speed.grade.explanation),
    });
  } else {
    lines.push({
      key: 'speed',
      label: 'Speed',
      grade: null,
      short: 'No grade',
      reason: view.speed.state === 'failed' ? failText(view.speed.reason) : 'Not measured yet.',
    });
  }
  return lines;
}
