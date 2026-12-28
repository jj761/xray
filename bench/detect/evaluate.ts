import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detect, loadRuleDir, type LoadedRules } from '@openhood/detect';
import type { Fixture } from './capture.js';
import { readLabels, readVocabulary } from './labels.js';
import { score, type Scores, type SiteOutcome } from './score.js';
import { BENCH_DIR } from './sites.js';

// Runs the engine on the stored snapshots, offline and deterministic, and scores it against
// the labels. Shared by pnpm bench:detect and the regression test.

export const FIXTURES_DIR = join(BENCH_DIR, 'fixtures');

export type SplitName = 'dev' | 'test';

export function readSplit(): Record<SplitName, string[]> {
  const split = JSON.parse(readFileSync(join(BENCH_DIR, 'split.json'), 'utf8')) as Record<
    SplitName,
    string[]
  >;
  return { dev: split.dev, test: split.test };
}

export function readFixture(siteId: string): Fixture | null {
  const file = join(FIXTURES_DIR, `${siteId}.json`);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Fixture) : null;
}

export interface Evaluation {
  split: SplitName;
  rulesetVersion: string;
  ruleCount: number;
  /** Sites in the split that could be scored: captured without a block and labeled. */
  scored: string[];
  /** Sites in the split left out, with the reason. */
  excluded: Array<{ site: string; reason: string }>;
  scores: Scores;
}

export function evaluate(split: SplitName, rules: LoadedRules = loadRuleDir()): Evaluation {
  const outcomes: SiteOutcome[] = [];
  const excluded: Evaluation['excluded'] = [];
  const vocabulary = readVocabulary();
  for (const site of readSplit()[split]) {
    const fixture = readFixture(site);
    if (!fixture) {
      excluded.push({ site, reason: 'not captured' });
      continue;
    }
    if (fixture.status !== 'ok' || !fixture.snapshot) {
      excluded.push({
        site,
        reason: fixture.detail ? `${fixture.status} (${fixture.detail})` : fixture.status,
      });
      continue;
    }
    const labels = readLabels(site, vocabulary);
    if (!labels) {
      excluded.push({ site, reason: 'not labeled' });
      continue;
    }
    outcomes.push({
      site,
      detected: detect(fixture.snapshot, rules).map((d) => ({ id: d.id, category: d.category })),
      labeled: labels.technologies.map((l) => ({ id: l.id, category: vocabulary[l.id]!.category })),
      unsure: labels.unsure.map((u) => u.id),
    });
  }
  return {
    split,
    rulesetVersion: rules.version,
    ruleCount: rules.count,
    scored: outcomes.map((o) => o.site),
    excluded,
    scores: score(outcomes),
  };
}
