import type { Grade } from './grade.js';

// Privacy grade (PLAN.md section 12.4): distinct third-party companies in the advertising or
// analytics categories that the page contacted before any interaction.

/** Most tracking companies allowed for each grade. More than the D limit is F. */
export const PRIVACY_MAX_TRACKERS: Readonly<Record<Exclude<Grade, 'F'>, number>> = {
  A: 0,
  B: 2,
  C: 5,
  D: 10,
};

/** The third-party categories that count. */
export const PRIVACY_TRACKER_CATEGORIES = ['advertising', 'analytics'] as const;

export interface PrivacyGrade {
  grade: Grade | null;
  trackers: number | null;
  explanation: string;
}

export function privacyGrade(trackers: string[] | null): PrivacyGrade {
  if (trackers === null) {
    return {
      grade: null,
      trackers: null,
      explanation: 'No grade: the page could not be loaded in the browser.',
    };
  }
  const n = trackers.length;
  const grade: Grade =
    n <= PRIVACY_MAX_TRACKERS.A
      ? 'A'
      : n <= PRIVACY_MAX_TRACKERS.B
        ? 'B'
        : n <= PRIVACY_MAX_TRACKERS.C
          ? 'C'
          : n <= PRIVACY_MAX_TRACKERS.D
            ? 'D'
            : 'F';
  if (n === 0) {
    return {
      grade,
      trackers: 0,
      explanation: `${grade}: no advertising or analytics companies contacted before any interaction.`,
    };
  }
  const names = [...trackers].sort((a, b) => a.localeCompare(b));
  const listed =
    names.length > 5
      ? `${names.slice(0, 5).join(', ')} and ${names.length - 5} more`
      : names.join(', ');
  const companies = n === 1 ? 'company' : 'companies';
  return {
    grade,
    trackers: n,
    explanation: `${grade}: ${n} advertising or analytics ${companies} contacted before any interaction (${listed}).`,
  };
}
