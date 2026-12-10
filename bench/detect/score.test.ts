import { describe, expect, it } from 'vitest';
import { prf, score, scoresTable } from './score.js';

const t = (id: string, category = 'cdn') => ({ id, category });

describe('score', () => {
  const s = score([
    {
      site: 'a',
      detected: [t('cloudflare'), t('react', 'js-framework'), t('jquery', 'js-library')],
      labeled: [t('cloudflare'), t('react', 'js-framework'), t('nginx', 'server')],
      unsure: [],
    },
    {
      site: 'b',
      detected: [t('cloudflare'), t('hotjar', 'session-replay')],
      labeled: [t('react', 'js-framework')],
      unsure: ['hotjar'],
    },
  ]);

  it('counts true and false positives and negatives, leaving unsure ones out', () => {
    expect(s.micro).toMatchObject({ tp: 2, fp: 2, fn: 2 });
    expect(s.falsePositives).toEqual([
      { site: 'a', id: 'jquery' },
      { site: 'b', id: 'cloudflare' },
    ]);
    expect(s.falseNegatives).toEqual([
      { site: 'a', id: 'nginx' },
      { site: 'b', id: 'react' },
    ]);
    expect(s.byTechnology.hotjar).toBeUndefined();
  });

  it('computes micro, per category and macro scores', () => {
    expect(s.micro.precision).toBe(0.5);
    expect(s.micro.recall).toBe(0.5);
    expect(s.byCategory.cdn).toMatchObject({ tp: 1, fp: 1, fn: 0, precision: 0.5, recall: 1 });
    expect(s.byTechnology.react).toMatchObject({ precision: 1, recall: 0.5 });
    // Macro precision averages over technologies that were detected (cloudflare, react, jquery).
    expect(s.macro.precision).toBeCloseTo((0.5 + 1 + 0) / 3);
    // Macro recall averages over technologies that were labeled (cloudflare, react, nginx).
    expect(s.macro.recall).toBeCloseTo((1 + 0.5 + 0) / 3);
    expect(s.macro.technologies).toBe(4);
  });

  it('gives no score where there is nothing to divide', () => {
    expect(prf({ tp: 0, fp: 0, fn: 0 })).toEqual({ precision: null, recall: null, f1: null });
    expect(prf({ tp: 0, fp: 0, fn: 3 })).toEqual({ precision: null, recall: 0, f1: 0 });
  });

  it('renders a table', () => {
    expect(scoresTable(s)).toContain('| All (micro) | 2 | 2 | 2 | 50.0% | 50.0% | 50.0% |');
  });
});
