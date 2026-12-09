// docs/security.md maps each defense to tests. This test keeps that table honest: every
// "file > group" reference must point at a real file that really contains that group.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const repoRoot = new URL('../../../', import.meta.url);
const doc = readFileSync(new URL('docs/security.md', repoRoot), 'utf8');

const references = [...doc.matchAll(/`([\w./-]+\.test\.ts) > ([^`]+)`/g)].map((m) => ({
  file: m[1] as string,
  group: m[2] as string,
}));

describe('docs/security.md test references', () => {
  it('lists at least one reference per implemented defense', () => {
    expect(references.length).toBeGreaterThanOrEqual(12);
  });

  it.each(references.map((r) => [r.file, r.group] as const))(
    '%s contains the group "%s"',
    (file, group) => {
      const url = new URL(file, repoRoot);
      expect(existsSync(url), `${file} does not exist`).toBe(true);
      const source = readFileSync(url, 'utf8');
      const found =
        source.includes(`describe('${group}'`) || source.includes(`describe("${group}"`);
      expect(found, `no describe('${group}') in ${file}`).toBe(true);
    },
  );
});
