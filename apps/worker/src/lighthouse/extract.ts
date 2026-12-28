import type { LighthouseRun } from '@openhood/shared';
import { OPPORTUNITY_AUDITS } from './settings.js';

// From a Lighthouse result (LHR) to the small run record the Speed section uses. The LHR is
// typed only as far as it is read here, so a changed field shows up as null, not as a crash.

interface Audit {
  title?: unknown;
  score?: unknown;
  numericValue?: unknown;
  metricSavings?: Record<string, unknown>;
  details?: unknown;
}

export interface LhrLike {
  lighthouseVersion?: unknown;
  runtimeError?: { code?: unknown; message?: unknown };
  categories?: { performance?: { score?: unknown } };
  audits?: Record<string, Audit | undefined>;
}

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;

const metric = (lhr: LhrLike, id: string): number | null => num(lhr.audits?.[id]?.numericValue);

/** The run record, or a page_failed record when Lighthouse could not score the page. */
export function runFromLhr(lhr: LhrLike, durationMs: number): LighthouseRun {
  const rawScore = num(lhr.categories?.performance?.score);
  if (lhr.runtimeError?.code || rawScore === null) {
    const code = lhr.runtimeError?.code;
    return {
      ok: false,
      reason: 'page_failed',
      detail: String(typeof code === 'string' && code ? code : 'NO_SCORE').slice(0, 200),
      durationMs,
    };
  }

  const opportunities: Extract<LighthouseRun, { ok: true }>['opportunities'] = [];
  for (const id of OPPORTUNITY_AUDITS) {
    const audit = lhr.audits?.[id];
    // An insight that passed (score 1) or does not apply (score null) is not an opportunity.
    if (!audit || typeof audit.score !== 'number' || audit.score >= 1) continue;
    const savings = audit.metricSavings ?? {};
    const ms = [num(savings.FCP), num(savings.LCP)].filter((v): v is number => v !== null);
    const debug = (audit.details as { debugData?: { wastedBytes?: unknown } } | undefined)
      ?.debugData;
    const bytes = num(debug?.wastedBytes);
    opportunities.push({
      id,
      title: String(audit.title ?? id).slice(0, 120),
      savingsMs: ms.length > 0 ? Math.round(Math.max(...ms)) : null,
      savingsBytes: bytes === null ? null : Math.round(bytes),
    });
  }

  return {
    ok: true,
    score: Math.round(Math.min(1, rawScore) * 100),
    metrics: {
      fcpMs: metric(lhr, 'first-contentful-paint'),
      lcpMs: metric(lhr, 'largest-contentful-paint'),
      tbtMs: metric(lhr, 'total-blocking-time'),
      cls: metric(lhr, 'cumulative-layout-shift'),
      speedIndexMs: metric(lhr, 'speed-index'),
    },
    opportunities,
    durationMs,
    lighthouseVersion: String(lhr.lighthouseVersion ?? 'unknown').slice(0, 20),
  };
}
