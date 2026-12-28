import type { LighthouseRun } from '@openhood/shared';

// Statistics and the decision rule of the Lighthouse variance study, written down before the
// first run (README.md in this folder, PLAN.md section 9.2).

export const RUNS_PER_SITE = 5;
/** A site whose score range is above this many points counts as unstable. */
export const RANGE_LIMIT = 10;
/** Scans use 3 runs when more than this share of the sites is unstable. */
export const UNSTABLE_SHARE_LIMIT = 0.25;

export interface RunRecord {
  site: string;
  url: string;
  round: number;
  startedAt: string;
  run: LighthouseRun;
}

export interface Spread {
  median: number;
  min: number;
  max: number;
  /** Interquartile range: third quartile minus first (linear interpolation). */
  iqr: number;
}

export const METRICS = ['score', 'fcpMs', 'lcpMs', 'tbtMs', 'cls', 'speedIndexMs'] as const;
export type MetricName = (typeof METRICS)[number];

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = sorted[lo] as number;
  const b = sorted[hi] as number;
  return a + (b - a) * (pos - lo);
}

export function spread(values: number[]): Spread | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    median: quantile(sorted, 0.5),
    min: sorted[0] as number,
    max: sorted.at(-1) as number,
    iqr: quantile(sorted, 0.75) - quantile(sorted, 0.25),
  };
}

export interface SiteSummary {
  site: string;
  url: string;
  completed: number;
  failures: string[];
  /** True when all runs finished, so the site counts in the decision. */
  counted: boolean;
  metrics: Partial<Record<MetricName, Spread>>;
  scoreRange: number | null;
}

export interface StudySummary {
  sites: SiteSummary[];
  countedSites: number;
  unstableSites: string[];
  unstableShare: number;
  /** The rule's outcome: runs per scan. */
  runsPerScan: 1 | 3;
  /** Median of the per site score ranges, the "about N points" stated when 1 run is used. */
  typicalRange: number | null;
}

export function summarize(
  records: RunRecord[],
  sites: Array<{ site: string; url: string }>,
): StudySummary {
  const out: SiteSummary[] = sites.map(({ site, url }) => {
    const runs = records.filter((r) => r.site === site);
    const ok = runs.flatMap((r) => (r.run.ok ? [r.run] : []));
    const failures = runs.flatMap((r) => (r.run.ok ? [] : [`${r.run.reason}: ${r.run.detail}`]));
    const metrics: SiteSummary['metrics'] = {};
    for (const m of METRICS) {
      const values = ok.flatMap((r) => {
        const v = m === 'score' ? r.score : r.metrics[m];
        return v === null ? [] : [v];
      });
      const s = spread(values);
      if (s) metrics[m] = s;
    }
    const counted = ok.length >= RUNS_PER_SITE;
    const score = metrics.score;
    return {
      site,
      url,
      completed: ok.length,
      failures,
      counted,
      metrics,
      scoreRange: counted && score ? score.max - score.min : null,
    };
  });
  const counted = out.filter((s) => s.counted);
  const unstable = counted.filter((s) => (s.scoreRange ?? 0) > RANGE_LIMIT).map((s) => s.site);
  const share = counted.length === 0 ? 0 : unstable.length / counted.length;
  const ranges = counted.map((s) => s.scoreRange as number);
  return {
    sites: out,
    countedSites: counted.length,
    unstableSites: unstable,
    unstableShare: share,
    runsPerScan: share > UNSTABLE_SHARE_LIMIT ? 3 : 1,
    typicalRange: ranges.length === 0 ? null : (spread(ranges) as Spread).median,
  };
}
