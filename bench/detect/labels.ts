import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATEGORIES } from '@openhood/detect';
import { z } from 'zod';
import { BENCH_DIR } from './sites.js';

// Labels (PLAN.md section 11.5, step 4): what each benchmark site really uses, written from the
// raw evidence in its snapshot or from a manual browser check, never from the engine's output.
// LABELING.md is the guide.

export const LABELS_DIR = join(BENCH_DIR, 'labels');

const TECH_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * The technology vocabulary: every id a label may use, with its display name and category.
 * Rules take their id and category from here, so labels and rules cannot drift apart.
 */
export const VocabularySchema = z.record(
  z.string().regex(TECH_ID),
  z.strictObject({ name: z.string().min(1).max(80), category: z.enum(CATEGORIES) }),
);
export type Vocabulary = z.infer<typeof VocabularySchema>;

export function readVocabulary(): Vocabulary {
  return VocabularySchema.parse(
    JSON.parse(readFileSync(join(BENCH_DIR, 'technologies.json'), 'utf8')),
  );
}

export const LabelSchema = z.strictObject({
  /** Technology id from technologies.json. */
  id: z.string().regex(TECH_ID),
  /** What the labeler saw, in words: "script src cdn.shopify.com/s/files/...", "header server: nginx". */
  evidence: z.array(z.string().min(3).max(300)).min(1),
});
export type Label = z.infer<typeof LabelSchema>;

export const SiteLabelsSchema = z.strictObject({
  site: z.string(),
  /** "snapshot" when every label comes from the stored snapshot, "snapshot+browser" when a manual check added any. */
  source: z.enum(['snapshot', 'snapshot+browser']),
  technologies: z.array(LabelSchema),
  /** Technologies the labeler suspected but could not confirm: not scored either way. */
  unsure: z
    .array(z.strictObject({ id: z.string().regex(TECH_ID), why: z.string().max(300) }))
    .default([]),
  notes: z.string().max(1000).optional(),
});
export type SiteLabels = z.infer<typeof SiteLabelsSchema>;

export function readLabels(siteId: string, vocabulary = readVocabulary()): SiteLabels | null {
  const file = join(LABELS_DIR, `${siteId}.json`);
  if (!existsSync(file)) return null;
  const labels = SiteLabelsSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  if (labels.site !== siteId) throw new Error(`${file}: site is "${labels.site}"`);
  const ids = labels.technologies.map((t) => t.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) throw new Error(`${file}: ${dup} is labeled twice`);
  for (const id of [...ids, ...labels.unsure.map((u) => u.id)]) {
    if (!vocabulary[id]) throw new Error(`${file}: ${id} is not in technologies.json`);
  }
  return labels;
}

export function labeledSites(): string[] {
  if (!existsSync(LABELS_DIR)) return [];
  return readdirSync(LABELS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -5))
    .sort();
}
