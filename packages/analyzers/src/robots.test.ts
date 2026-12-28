import { describe, expect, it } from 'vitest';
import { checkRobots, matchLength, parseRobots } from './robots.js';

describe('matchLength', () => {
  it.each([
    ['/private', '/private', true],
    ['/private', '/private/x', true],
    ['/private', '/privat', false],
    ['/private', '/other', false],
    ['/', '/anything', true],
    ['/a*c', '/abc', true],
    ['/a*c', '/ac', true],
    ['/a*c', '/ab', false],
    ['/*.php$', '/x/index.php', true],
    ['/*.php$', '/x/index.php?x=1', false],
    ['/*.php$', '/index.phpx', false],
    ['/a$', '/a', true],
    ['/a$', '/ab', false],
    ['/a*$', '/abc', true],
    ['/*/secret', '/x/secret', true],
    ['/*/secret', '/secret', false],
    ['*', '/x', true],
    ['', '/x', false],
  ])('pattern %j on %j matches: %s', (pattern, path, expected) => {
    expect(matchLength(pattern, path) >= 0).toBe(expected);
  });

  it('stays fast on a hostile pattern with many wildcards', () => {
    const started = Date.now();
    matchLength('/' + 'a*'.repeat(5000) + 'b', '/' + 'a'.repeat(5000));
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('parseRobots', () => {
  it('shares one group between consecutive user agents and ignores comments', () => {
    const groups = parseRobots(
      [
        'User-agent: a',
        'User-agent: B/1.0 # note',
        'Disallow: /x',
        '',
        'user-agent: *',
        'allow: /',
      ].join('\n'),
    );
    expect(groups).toEqual([
      { agents: ['a', 'b'], rules: [{ allow: false, path: '/x' }] },
      { agents: ['*'], rules: [{ allow: true, path: '/' }] },
    ]);
  });

  it('ignores a rule that appears before any user agent and unknown fields', () => {
    expect(parseRobots('Disallow: /x\nSitemap: https://a.example/s.xml\nCrawl-delay: 10')).toEqual(
      [],
    );
  });

  it('handles Windows line endings', () => {
    expect(parseRobots('User-agent: *\r\nDisallow: /a\r\n')).toHaveLength(1);
  });
});

describe('checkRobots', () => {
  it('allows everything when there is no robots.txt content', () => {
    expect(checkRobots('', '/')).toEqual({ allowedForScanner: true, wildcardDisallows: false });
  });

  it('blocks the scan only when a group names OpenhoodScanner', () => {
    const txt = 'User-agent: OpenhoodScanner\nDisallow: /\n';
    expect(checkRobots(txt, '/page')).toEqual({
      allowedForScanner: false,
      wildcardDisallows: false,
    });
  });

  it('reports a wildcard disallow without blocking the scan', () => {
    const txt = 'User-agent: *\nDisallow: /\n';
    expect(checkRobots(txt, '/page')).toEqual({ allowedForScanner: true, wildcardDisallows: true });
  });

  it('uses the OpenhoodScanner group and ignores the wildcard group for the scan', () => {
    const txt = 'User-agent: *\nDisallow: /\n\nUser-agent: openhoodscanner\nAllow: /\n';
    expect(checkRobots(txt, '/page')).toEqual({ allowedForScanner: true, wildcardDisallows: true });
  });

  it('lets the longest matching rule win and Allow win a tie', () => {
    const longest = 'User-agent: openhoodscanner\nDisallow: /a\nAllow: /a/b\n';
    expect(checkRobots(longest, '/a/b/c').allowedForScanner).toBe(true);
    expect(checkRobots(longest, '/a/x').allowedForScanner).toBe(false);
    const tie = 'User-agent: openhoodscanner\nDisallow: /a\nAllow: /a\n';
    expect(checkRobots(tie, '/a').allowedForScanner).toBe(true);
  });

  it('treats an empty Disallow as allowing everything', () => {
    expect(checkRobots('User-agent: openhoodscanner\nDisallow:\n', '/x').allowedForScanner).toBe(
      true,
    );
  });

  it('matches the path including the query string', () => {
    const txt = 'User-agent: openhoodscanner\nDisallow: /*?session=\n';
    expect(checkRobots(txt, '/p?session=1').allowedForScanner).toBe(false);
    expect(checkRobots(txt, '/p?other=1').allowedForScanner).toBe(true);
  });

  it('does not treat another bot as the scanner', () => {
    expect(checkRobots('User-agent: Googlebot\nDisallow: /\n', '/').allowedForScanner).toBe(true);
  });
});
