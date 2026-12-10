import { describe, expect, it } from 'vitest';
import { bansMarketingWords, checkText, isCheckedFile } from './text-rules.js';

const EM = String.fromCodePoint(0x2014);
const EN = String.fromCodePoint(0x2013);

describe('text rules', () => {
  it('flags an em dash', () => {
    const v = checkText('a.ts', `one\ntwo ${EM} three`);
    expect(v).toEqual([{ file: 'a.ts', line: 2, message: 'contains an em dash or en dash' }]);
  });

  it('flags an en dash', () => {
    expect(checkText('a.md', `pages 2${EN}5`)).toHaveLength(1);
  });

  it('accepts a plain hyphen and normal text', () => {
    expect(checkText('a.ts', 'cache-key: 2 to 5')).toEqual([]);
  });

  it('bans marketing words only in README, UI and docs', () => {
    expect(checkText('README.md', 'A Seamless tool')).toHaveLength(1);
    expect(checkText('apps/web/src/App.tsx', 'unlock more')).toHaveLength(1);
    expect(checkText('docs/security.md', 'powerful')).toHaveLength(1);
    expect(checkText('packages/geo/src/index.ts', 'powerful')).toEqual([]);
  });

  it('decides which files are checked', () => {
    expect(bansMarketingWords('docs\\a.md')).toBe(true);
    expect(isCheckedFile('pnpm-lock.yaml')).toBe(false);
    expect(isCheckedFile('src/a.ts')).toBe(true);
    expect(isCheckedFile('logo.png')).toBe(false);
    expect(isCheckedFile('bench/detect/fixtures/site.json')).toBe(false);
  });
});
