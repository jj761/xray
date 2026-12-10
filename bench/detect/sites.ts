import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The benchmark site list (PLAN.md section 11.5, step 1). It was fixed and committed before
// any capture or labeling.

export const BENCH_DIR = dirname(fileURLToPath(import.meta.url));

export interface Site {
  id: string;
  url: string;
  group: string;
  region: string;
}

export function readSites(file = join(BENCH_DIR, 'sites.csv')): Site[] {
  const lines = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '');
  const [header, ...rows] = lines;
  if (header !== 'id,url,group,region') throw new Error(`unexpected header in ${file}`);
  const sites = rows.map((row, i) => {
    const [id, url, group, region, ...rest] = row.split(',');
    if (!id || !url || !group || !region || rest.length > 0) {
      throw new Error(`bad row ${i + 2} in ${file}: ${row}`);
    }
    return { id, url, group, region };
  });
  const seen = new Set<string>();
  for (const s of sites) {
    if (seen.has(s.id)) throw new Error(`duplicate id ${s.id}`);
    seen.add(s.id);
  }
  return sites;
}

/** mulberry32: a small seeded generator, so the split can be recomputed and checked. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SPLIT_SEED = 20261209;

/** Seeded Fisher-Yates shuffle, then the first 60% are dev and the rest test. */
export function splitSites(ids: string[], seed = SPLIT_SEED): { dev: string[]; test: string[] } {
  const rand = seededRandom(seed);
  const order = [...ids].sort();
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j] as string, order[i] as string];
  }
  const cut = Math.round(order.length * 0.6);
  return { dev: order.slice(0, cut).sort(), test: order.slice(cut).sort() };
}
