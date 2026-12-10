import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRules, RuleError, type RuleSet } from './engine.js';

// Rules live in packages/detect/rules/<category>/<id>.json (PLAN.md section 11.1). This reads
// them, checks that each file sits where its contents say it should, and computes the ruleset
// version stored with every report.

export const RULES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'rules');

export interface LoadedRules extends RuleSet {
  /**
   * First 12 hex characters of a sha256 over every rule file (path and bytes, sorted by path).
   * Any change to any rule changes it, so a stored report says which rules produced it.
   */
  version: string;
  count: number;
}

export function loadRuleDir(dir: string = RULES_DIR): LoadedRules {
  const files: string[] = [];
  for (const category of readdirSync(dir, { withFileTypes: true })) {
    if (!category.isDirectory()) continue;
    for (const file of readdirSync(join(dir, category.name))) {
      if (file.endsWith('.json')) files.push(join(dir, category.name, file));
    }
  }
  files.sort();
  const hash = createHash('sha256');
  const inputs: unknown[] = [];
  for (const file of files) {
    const rel = relative(dir, file).split(sep).join('/');
    const text = readFileSync(file, 'utf8');
    hash.update(rel).update('\0').update(text).update('\0');
    let json: { id?: unknown; category?: unknown };
    try {
      json = JSON.parse(text) as typeof json;
    } catch (error) {
      throw new RuleError(rel, `not valid JSON: ${(error as Error).message}`);
    }
    const [folder, name] = rel.split('/');
    if (json.category !== folder)
      throw new RuleError(rel, `category must be "${folder}" to match its folder`);
    if (`${String(json.id)}.json` !== name) throw new RuleError(rel, 'file name must be <id>.json');
    inputs.push(json);
  }
  const set = loadRules(inputs);
  return { ...set, version: hash.digest('hex').slice(0, 12), count: inputs.length };
}
