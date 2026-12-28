import type { SpeedSection } from '@openhood/shared';

// Chrome UX Report (PLAN.md section 9.3): real-user Core Web Vitals at the 75th percentile, for
// the page's URL when Google has data for it, else for its origin. This file turns an API answer
// into the section's crux part; the worker does the HTTP calls.

export type CruxPart = SpeedSection['crux'];

/** Shown when neither the URL nor the origin has a record (H3). */
export const CRUX_NO_DATA = "Not enough real-user data in Google's Chrome UX Report for this site.";
export const CRUX_NOT_CONFIGURED =
  'Real-user data is not available: no Chrome UX Report key is set.';
export const CRUX_FAILED = 'Real-user data could not be fetched from the Chrome UX Report.';

/** API metric names for each field of the section. TTFB has had two names. */
const METRIC_KEYS = {
  lcp: ['largest_contentful_paint'],
  inp: ['interaction_to_next_paint'],
  cls: ['cumulative_layout_shift'],
  fcp: ['first_contentful_paint'],
  ttfb: ['experimental_time_to_first_byte', 'time_to_first_byte'],
} as const;

type CruxMetric = NonNullable<CruxPart['lcp']>;

const share = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
};

/**
 * One metric from the API: p75 from percentiles (a string for CLS), and the good, needs
 * improvement and poor shares from the three histogram bins in that order. Null when the
 * metric is missing or its p75 is not a number.
 */
export function parseCruxMetric(raw: unknown): CruxMetric | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as { percentiles?: { p75?: unknown }; histogram?: Array<{ density?: unknown }> };
  const p75 = Number(m.percentiles?.p75);
  if (
    m.percentiles?.p75 === undefined ||
    m.percentiles.p75 === null ||
    !Number.isFinite(p75) ||
    p75 < 0
  ) {
    return null;
  }
  const bins = Array.isArray(m.histogram) ? m.histogram : [];
  return {
    p75,
    good: share(bins[0]?.density),
    needsImprovement: share(bins[1]?.density),
    poor: share(bins[2]?.density),
  };
}

/** The crux part from a queryRecord answer body, for the level that answered. */
export function cruxFromRecord(body: unknown, level: 'url' | 'origin'): CruxPart {
  const metrics =
    (body as { record?: { metrics?: Record<string, unknown> } } | null)?.record?.metrics ?? {};
  const pick = (keys: readonly string[]) => {
    for (const k of keys) {
      const parsed = parseCruxMetric(metrics[k]);
      if (parsed) return parsed;
    }
    return null;
  };
  const part: CruxPart = {
    level,
    lcp: pick(METRIC_KEYS.lcp),
    inp: pick(METRIC_KEYS.inp),
    cls: pick(METRIC_KEYS.cls),
    fcp: pick(METRIC_KEYS.fcp),
    ttfb: pick(METRIC_KEYS.ttfb),
    missingReason: null,
  };
  if (!part.lcp && !part.inp && !part.cls && !part.fcp && !part.ttfb) {
    return cruxMissing(CRUX_NO_DATA);
  }
  return part;
}

export function cruxMissing(reason: string): CruxPart {
  return {
    level: null,
    lcp: null,
    inp: null,
    cls: null,
    fcp: null,
    ttfb: null,
    missingReason: reason,
  };
}

/** The p75 values the speed grade looks at, or null when there is no record. */
export function cruxForGrade(
  crux: CruxPart,
): { lcpMs: number | null; inpMs: number | null; cls: number | null } | null {
  if (crux.level === null) return null;
  return { lcpMs: crux.lcp?.p75 ?? null, inpMs: crux.inp?.p75 ?? null, cls: crux.cls?.p75 ?? null };
}
