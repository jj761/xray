// Scoring (PLAN.md section 11.5, step 5). For each site: true positives are detected technologies
// that are labeled, false positives are detected ones that are not labeled (unless the labeler
// marked them "unsure", which are left out of the score both ways), false negatives are labeled
// ones that were not detected.
//
// Micro scores sum the counts over every (site, technology) pair. Macro scores average the
// per technology scores: precision over the technologies that were detected at least once,
// recall over the technologies that were labeled at least once, F1 over both (0 when a
// technology never has a true positive).

export interface SiteOutcome {
  site: string;
  /** Detected technology ids with their categories. */
  detected: Array<{ id: string; category: string }>;
  /** Labeled technology ids with their categories. */
  labeled: Array<{ id: string; category: string }>;
  unsure: string[];
}

export interface Counts {
  tp: number;
  fp: number;
  fn: number;
}

export interface Prf {
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

export interface Scores {
  sites: number;
  micro: Counts & Prf;
  macro: Prf & { technologies: number };
  byCategory: Record<string, Counts & Prf & { macro: Prf }>;
  byTechnology: Record<string, Counts & Prf & { category: string }>;
  falsePositives: Array<{ site: string; id: string }>;
  falseNegatives: Array<{ site: string; id: string }>;
}

const ratio = (a: number, b: number): number | null => (b === 0 ? null : a / b);

export function prf(c: Counts): Prf {
  const precision = ratio(c.tp, c.tp + c.fp);
  const recall = ratio(c.tp, c.tp + c.fn);
  const f1 =
    c.tp === 0 && c.fp + c.fn === 0 ? null : c.tp === 0 ? 0 : (2 * c.tp) / (2 * c.tp + c.fp + c.fn);
  return { precision, recall, f1 };
}

const mean = (xs: Array<number | null>): number | null => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length === 0 ? null : v.reduce((a, b) => a + b, 0) / v.length;
};

function macroOf(techs: Array<Counts & Prf>): Prf {
  return {
    precision: mean(techs.map((t) => t.precision)),
    recall: mean(techs.map((t) => t.recall)),
    f1: mean(techs.map((t) => t.f1)),
  };
}

export function score(outcomes: SiteOutcome[]): Scores {
  const tech = new Map<string, Counts & { category: string }>();
  const fps: Scores['falsePositives'] = [];
  const fns: Scores['falseNegatives'] = [];
  const bump = (id: string, category: string, key: keyof Counts): void => {
    const t = tech.get(id) ?? { tp: 0, fp: 0, fn: 0, category };
    t[key] += 1;
    tech.set(id, t);
  };
  for (const o of outcomes) {
    const labeled = new Map(o.labeled.map((l) => [l.id, l.category]));
    const detected = new Map(o.detected.map((d) => [d.id, d.category]));
    const unsure = new Set(o.unsure);
    for (const [id, category] of detected) {
      if (labeled.has(id)) bump(id, labeled.get(id)!, 'tp');
      else if (!unsure.has(id)) {
        bump(id, category, 'fp');
        fps.push({ site: o.site, id });
      }
    }
    for (const [id, category] of labeled) {
      if (!detected.has(id)) {
        bump(id, category, 'fn');
        fns.push({ site: o.site, id });
      }
    }
  }

  const byTechnology: Scores['byTechnology'] = {};
  for (const [id, c] of [...tech].sort(([a], [b]) => a.localeCompare(b))) {
    byTechnology[id] = { ...c, ...prf(c) };
  }
  const sum = (ts: Counts[]): Counts => ({
    tp: ts.reduce((a, t) => a + t.tp, 0),
    fp: ts.reduce((a, t) => a + t.fp, 0),
    fn: ts.reduce((a, t) => a + t.fn, 0),
  });
  const all = Object.values(byTechnology);
  const byCategory: Scores['byCategory'] = {};
  for (const category of [...new Set(all.map((t) => t.category))].sort()) {
    const ts = all.filter((t) => t.category === category);
    const c = sum(ts);
    byCategory[category] = { ...c, ...prf(c), macro: macroOf(ts) };
  }
  const micro = sum(all);
  return {
    sites: outcomes.length,
    micro: { ...micro, ...prf(micro) },
    macro: { ...macroOf(all), technologies: all.length },
    byCategory,
    byTechnology,
    falsePositives: fps,
    falseNegatives: fns,
  };
}

const pct = (x: number | null): string => (x === null ? 'n/a' : `${(x * 100).toFixed(1)}%`);

/** A Markdown table of the scores, for results and docs/benchmark.md. */
export function scoresTable(s: Scores): string {
  const rows = [
    '| Scope | TP | FP | FN | Precision | Recall | F1 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    `| All (micro) | ${s.micro.tp} | ${s.micro.fp} | ${s.micro.fn} | ${pct(s.micro.precision)} | ${pct(s.micro.recall)} | ${pct(s.micro.f1)} |`,
    `| All (macro, ${s.macro.technologies} technologies) | | | | ${pct(s.macro.precision)} | ${pct(s.macro.recall)} | ${pct(s.macro.f1)} |`,
  ];
  for (const [category, c] of Object.entries(s.byCategory)) {
    rows.push(
      `| ${category} | ${c.tp} | ${c.fp} | ${c.fn} | ${pct(c.precision)} | ${pct(c.recall)} | ${pct(c.f1)} |`,
    );
  }
  return rows.join('\n');
}
