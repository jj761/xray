import { describe, expect, it } from 'vitest';
import { cacheKeyFor, keyHash } from './cache-key.js';

describe('cacheKeyFor', () => {
  it.each([
    ['https://Example.com/', 'https://example.com'],
    ['https://example.com', 'https://example.com'],
    ['https://example.com:443/', 'https://example.com'],
    ['http://example.com:80/x', 'http://example.com/x'],
    ['https://example.com/a/', 'https://example.com/a'],
    ['https://example.com/a//', 'https://example.com/a'],
    ['https://example.com/a#frag', 'https://example.com/a'],
    ['https://example.com/a?b=1', 'https://example.com/a?b=1'],
    ['https://example.com:8443/a', 'https://example.com:8443/a'],
  ])('%s becomes %s', (input, expected) => {
    expect(cacheKeyFor(input)).toBe(expected);
  });

  it('keeps http and https apart and keeps different queries apart', () => {
    expect(cacheKeyFor('http://example.com/')).not.toBe(cacheKeyFor('https://example.com/'));
    expect(cacheKeyFor('https://example.com/?a=1')).not.toBe(
      cacheKeyFor('https://example.com/?a=2'),
    );
  });
});

describe('keyHash', () => {
  it('is 32 hex characters and stable', () => {
    expect(keyHash('https://example.com')).toMatch(/^[0-9a-f]{32}$/);
    expect(keyHash('a')).toBe(keyHash('a'));
    expect(keyHash('a')).not.toBe(keyHash('b'));
  });
});
