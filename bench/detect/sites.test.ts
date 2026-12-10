import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BENCH_DIR, readSites, splitSites, SPLIT_SEED } from './sites.js';

describe('benchmark site list', () => {
  const sites = readSites();

  it('has at least 120 sites with unique ids and https URLs', () => {
    expect(sites.length).toBeGreaterThanOrEqual(120);
    for (const s of sites) {
      expect(s.id).toMatch(/^[a-z0-9-]+$/);
      expect(new URL(s.url).protocol).toBe('https:');
    }
  });

  it('split.json is the seeded split of sites.csv, so neither was edited by hand', () => {
    const committed = JSON.parse(readFileSync(join(BENCH_DIR, 'split.json'), 'utf8')) as {
      seed: number;
      dev: string[];
      test: string[];
    };
    expect(committed.seed).toBe(SPLIT_SEED);
    expect({ dev: committed.dev, test: committed.test }).toEqual(
      splitSites(
        sites.map((s) => s.id),
        SPLIT_SEED,
      ),
    );
    expect(committed.dev.length / sites.length).toBeCloseTo(0.6, 1);
  });

  it('the split is a partition', () => {
    const { dev, test } = splitSites(sites.map((s) => s.id));
    expect(new Set([...dev, ...test]).size).toBe(sites.length);
    expect(dev.filter((id) => test.includes(id))).toEqual([]);
  });
});
