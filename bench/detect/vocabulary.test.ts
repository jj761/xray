import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RULES_DIR } from '@openhood/detect';
import { describe, expect, it } from 'vitest';
import { readVocabulary } from './labels.js';
import { PROBE_PATHS, PROBE_SELECTORS } from './probes.js';

interface RuleFile {
  id: string;
  name: string;
  category: string;
  signals: {
    jsGlobals?: { path: string }[];
    selectors?: { css: string }[];
  };
}

function readRuleFiles(): RuleFile[] {
  const rules: RuleFile[] = [];
  for (const category of readdirSync(RULES_DIR, { withFileTypes: true })) {
    if (!category.isDirectory()) continue;
    for (const file of readdirSync(join(RULES_DIR, category.name))) {
      if (!file.endsWith('.json')) continue;
      rules.push(
        JSON.parse(readFileSync(join(RULES_DIR, category.name, file), 'utf8')) as RuleFile,
      );
    }
  }
  return rules;
}

describe('rules and the benchmark vocabulary', () => {
  const vocabulary = readVocabulary();
  const rules = readRuleFiles();

  it('gives every rule an id, name and category from the vocabulary', () => {
    for (const rule of rules) {
      expect(vocabulary[rule.id], rule.id).toEqual({ name: rule.name, category: rule.category });
    }
  });

  it('only reads JS globals and selectors that the capture probes', () => {
    // A rule on a global or selector that is never probed could not match a fixture, so its
    // benchmark score would say nothing about it.
    const paths = new Set(PROBE_PATHS);
    const selectors = new Set(PROBE_SELECTORS);
    for (const rule of rules) {
      for (const g of rule.signals.jsGlobals ?? []) {
        expect(paths.has(g.path), `${rule.id} reads ${g.path}`).toBe(true);
      }
      for (const s of rule.signals.selectors ?? []) {
        expect(selectors.has(s.css), `${rule.id} reads ${s.css}`).toBe(true);
      }
    }
  });
});
