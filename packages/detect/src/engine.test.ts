import { describe, expect, it } from 'vitest';
import { detect, loadRules, MAX_INPUT_CHARS, RuleError, type RuleSet } from './engine.js';
import type { RuleInput } from './schema.js';
import { stripQuery, type SignalSnapshot } from './snapshot.js';

const snap = (over: Partial<SignalSnapshot> = {}): SignalSnapshot => ({
  url: 'https://example.com/',
  headers: {},
  cookies: [],
  scriptSrcs: [],
  meta: [],
  requestUrls: [],
  jsGlobals: {},
  selectors: {},
  dns: [],
  ...over,
});

const rule = (
  id: string,
  signals: RuleInput['signals'],
  extra: Partial<RuleInput> = {},
): RuleInput => ({
  id,
  name: id.toUpperCase(),
  category: 'misc',
  website: `https://${id}.example`,
  signals,
  ...extra,
});

const run = (rules: RuleInput[], s: SignalSnapshot) => detect(s, loadRules(rules));
const ids = (rules: RuleInput[], s: SignalSnapshot) => run(rules, s).map((d) => d.id);

describe('detect: matchers', () => {
  it('matches a header by presence and by value, with the version from a group', () => {
    const r = rule('nextjs', {
      headers: [{ name: 'x-powered-by', value: '^Next\\.js ?([\\d.]+)?', version: '$1' }],
    });
    const [d] = run([r], snap({ headers: { 'x-powered-by': 'Next.js 14.2.3' } }));
    expect(d).toMatchObject({ id: 'nextjs', version: '14.2.3', confidence: 100 });
    expect(d?.evidence).toEqual([{ type: 'header', detail: 'x-powered-by: Next.js 14.2.3' }]);
    expect(ids([r], snap({ headers: { 'x-powered-by': 'Express' } }))).toEqual([]);
    expect(
      ids([rule('a', { headers: [{ name: 'x-a' }] })], snap({ headers: { 'x-a': '' } })),
    ).toEqual(['a']);
  });

  it('gives no version when the group did not take part in the match', () => {
    const r = rule('nextjs', {
      headers: [{ name: 'x-powered-by', value: '^Next\\.js ?([\\d.]+)?', version: '$1' }],
    });
    expect(run([r], snap({ headers: { 'x-powered-by': 'Next.js' } }))[0]?.version).toBeNull();
  });

  it('matches cookie names case-insensitively and never needs values', () => {
    const r = rule('php', { cookies: [{ name: '^PHPSESSID$' }] });
    const [d] = run([r], snap({ cookies: ['phpsessid'] }));
    expect(d?.evidence).toEqual([{ type: 'cookie', detail: 'cookie phpsessid' }]);
  });

  it('matches script src and request URLs, one piece of evidence per signal', () => {
    const r = rule('next', {
      scriptSrc: [{ pattern: '/_next/static/', confidence: 60 }],
      requestUrls: [{ pattern: '/_next/data/', confidence: 40 }],
    });
    const [d] = run(
      [r],
      snap({
        scriptSrcs: ['https://e.com/_next/static/a.js', 'https://e.com/_next/static/b.js'],
        requestUrls: ['https://e.com/_next/data/x.json'],
      }),
    );
    expect(d?.confidence).toBe(100);
    expect(d?.evidence.map((e) => e.type)).toEqual(['scriptSrc', 'requestUrl']);
  });

  it('matches meta tags by key and content, with a version', () => {
    const r = rule('wordpress', {
      meta: [{ name: 'generator', content: '^WordPress ?([\\d.]+)?', version: '$1' }],
    });
    const [d] = run([r], snap({ meta: [{ key: 'Generator', content: 'WordPress 6.5.2' }] }));
    expect(d).toMatchObject({ version: '6.5.2' });
    expect(d?.evidence[0]?.detail).toBe('<meta generator="WordPress 6.5.2">');
    expect(ids([r], snap({ meta: [{ key: 'description', content: 'WordPress 6' }] }))).toEqual([]);
  });

  it('matches JS globals by existence and by value, and takes "value" as the version', () => {
    const r = rule('jquery', { jsGlobals: [{ path: 'jQuery.fn.jquery', version: 'value' }] });
    const [d] = run([r], snap({ jsGlobals: { 'jQuery.fn.jquery': '3.7.1' } }));
    expect(d).toMatchObject({ version: '3.7.1' });
    expect(d?.evidence[0]?.detail).toBe('window.jQuery.fn.jquery = "3.7.1"');

    const exists = rule('next', { jsGlobals: [{ path: '__NEXT_DATA__' }] });
    expect(
      run([exists], snap({ jsGlobals: { __NEXT_DATA__: null } }))[0]?.evidence[0]?.detail,
    ).toBe('window.__NEXT_DATA__ exists');
    const byValue = rule('vue3', { jsGlobals: [{ path: 'Vue.version', value: '^3\\.' }] });
    expect(ids([byValue], snap({ jsGlobals: { 'Vue.version': '2.7.0' } }))).toEqual([]);
    expect(ids([byValue], snap({ jsGlobals: { 'Vue.version': null } }))).toEqual([]);
    expect(ids([byValue], snap({ jsGlobals: { 'Vue.version': '3.4.0' } }))).toEqual(['vue3']);
  });

  it('does not see inherited properties of the globals record as probe results', () => {
    const r = rule('proto', { jsGlobals: [{ path: 'constructor' }] });
    expect(ids([r], snap())).toEqual([]);
  });

  it('matches selectors and DNS records', () => {
    const sel = rule('next', { selectors: [{ css: '#__next' }] });
    expect(ids([sel], snap({ selectors: { '#__next': true } }))).toEqual(['next']);
    expect(ids([sel], snap({ selectors: { '#__next': false } }))).toEqual([]);
    const dns = rule('gworkspace', { dns: [{ type: 'MX', pattern: 'aspmx\\.l\\.google\\.com' }] });
    expect(ids([dns], snap({ dns: [{ type: 'MX', value: '1 aspmx.l.google.com.' }] }))).toEqual([
      'gworkspace',
    ]);
    expect(ids([dns], snap({ dns: [{ type: 'TXT', value: 'aspmx.l.google.com' }] }))).toEqual([]);
  });

  it('refuses page text as a version', () => {
    const r = rule('x', { headers: [{ name: 'server', value: '^x/(.+)$', version: '$1' }] });
    expect(
      run([r], snap({ headers: { server: 'x/<script>alert(1)</script>' } }))[0]?.version,
    ).toBeNull();
    expect(run([r], snap({ headers: { server: 'x/2.4.1-beta' } }))[0]?.version).toBe('2.4.1-beta');
  });
});

describe('detect: confidence and versions', () => {
  it('adds signal confidences, caps at 100 and reports from 50', () => {
    const r = rule('a', {
      cookies: [{ name: '^a$', confidence: 30 }],
      selectors: [{ css: '.a', confidence: 30 }],
      headers: [{ name: 'x-a', confidence: 90 }],
    });
    expect(ids([r], snap({ cookies: ['a'] }))).toEqual([]);
    expect(run([r], snap({ cookies: ['a'], selectors: { '.a': true } }))[0]?.confidence).toBe(60);
    expect(run([r], snap({ cookies: ['a'], headers: { 'x-a': '1' } }))[0]?.confidence).toBe(100);
  });

  it('takes the version from the most confident signal that has one', () => {
    const r = rule('a', {
      headers: [{ name: 'x-low', value: '(\\d+)', version: '$1', confidence: 50 }],
      meta: [{ name: 'generator', content: 'A (\\d+)', version: '$1', confidence: 90 }],
    });
    const d = run(
      [r],
      snap({ headers: { 'x-low': '1' }, meta: [{ key: 'generator', content: 'A 2' }] }),
    )[0];
    expect(d?.version).toBe('2');
  });
});

describe('detect: implies and excludes', () => {
  it('applies implies transitively with evidence, and survives cycles', () => {
    const rules = [
      rule('nextjs', { headers: [{ name: 'x-next' }] }, { implies: ['react'] }),
      rule('react', {}, { implies: ['nodejs-ish'] }),
      rule('nodejs-ish', {}, { implies: ['react'] }),
    ];
    const found = run(rules, snap({ headers: { 'x-next': '1' } }));
    expect(found.map((d) => d.id).sort()).toEqual(['nextjs', 'nodejs-ish', 'react']);
    expect(found.find((d) => d.id === 'react')?.evidence).toEqual([
      { type: 'implied', detail: 'implied by NEXTJS' },
    ]);
    expect(found.find((d) => d.id === 'nodejs-ish')?.evidence).toEqual([
      { type: 'implied', detail: 'implied by REACT' },
    ]);
  });

  it('keeps direct evidence when a technology is also implied', () => {
    const rules = [
      rule('nextjs', { headers: [{ name: 'x-next' }] }, { implies: ['react'] }),
      rule('react', { selectors: [{ css: '[data-reactroot]', confidence: 50 }] }),
    ];
    const r = run(
      rules,
      snap({ headers: { 'x-next': '1' }, selectors: { '[data-reactroot]': true } }),
    ).find((d) => d.id === 'react');
    expect(r?.evidence.map((e) => e.type)).toEqual(['selector', 'implied']);
    expect(r?.confidence).toBe(100);
  });

  it('removes an excluded technology unless it is more confident', () => {
    const rules = [
      rule('nginx', { headers: [{ name: 'server', value: 'nginx' }] }, { excludes: ['apache'] }),
      rule('apache', { cookies: [{ name: '^ap$', confidence: 60 }] }),
    ];
    expect(ids(rules, snap({ headers: { server: 'nginx' }, cookies: ['ap'] }))).toEqual(['nginx']);
    const weak = [
      rule(
        'nginx',
        { headers: [{ name: 'server', value: 'nginx', confidence: 50 }] },
        { excludes: ['apache'] },
      ),
      rule('apache', { cookies: [{ name: '^ap$', confidence: 90 }] }),
    ];
    expect(ids(weak, snap({ headers: { server: 'nginx' }, cookies: ['ap'] })).sort()).toEqual([
      'apache',
      'nginx',
    ]);
  });

  it('sorts by category, then name', () => {
    const rules = [
      rule('b', { headers: [{ name: 'x-b' }] }, { category: 'server' }),
      rule('a', { headers: [{ name: 'x-a' }] }, { category: 'server' }),
      rule('c', { headers: [{ name: 'x-c' }] }, { category: 'analytics' }),
    ];
    expect(ids(rules, snap({ headers: { 'x-a': '', 'x-b': '', 'x-c': '' } }))).toEqual([
      'c',
      'a',
      'b',
    ]);
  });
});

describe('loadRules: safety and validation', () => {
  it('rejects a regex that can backtrack catastrophically, at load time', () => {
    expect(() => loadRules([rule('evil', { scriptSrc: [{ pattern: '(a+)+$' }] })])).toThrow(
      RuleError,
    );
    expect(() => loadRules([rule('evil', { scriptSrc: [{ pattern: '(a+)+$' }] })])).toThrow(
      /backtrack/,
    );
  });

  it('rejects an invalid regex, an unknown reference, self reference and duplicate ids', () => {
    expect(() => loadRules([rule('a', { scriptSrc: [{ pattern: '(' }] })])).toThrow(
      /invalid regex/,
    );
    expect(() => loadRules([rule('a', {}, { implies: ['nope'] })])).toThrow(/unknown rule nope/);
    expect(() => loadRules([rule('a', {}, { excludes: ['a'] })])).toThrow(/itself/);
    expect(() => loadRules([rule('a', {}), rule('a', {})])).toThrow(/duplicate/);
  });

  it('rejects fields the schema does not know, bad categories, http websites and bad paths', () => {
    expect(() => loadRules([{ ...rule('a', {}), extra: 1 }])).toThrow(RuleError);
    expect(() => loadRules([rule('a', {}, { category: 'nope' as never })])).toThrow(/category/);
    expect(() => loadRules([rule('a', {}, { website: 'http://a.example' })])).toThrow(/https/);
    expect(() => loadRules([rule('a', { jsGlobals: [{ path: 'a()' }] })])).toThrow(/path/);
    expect(() => loadRules([rule('a', { headers: [{ name: 'X-Upper' }] })])).toThrow(/lowercase/);
    expect(() =>
      loadRules([rule('a', { headers: [{ name: 'x', value: 'y', version: '1.0' }] })]),
    ).toThrow(/version/);
  });

  it('collects the probe paths and selectors the page probe needs, without duplicates', () => {
    const set: RuleSet = loadRules([
      rule('a', { jsGlobals: [{ path: 'React.version' }], selectors: [{ css: '#root' }] }),
      rule('b', { jsGlobals: [{ path: 'React.version' }, { path: 'Vue' }] }),
    ]);
    expect(set.probePaths).toEqual(['React.version', 'Vue']);
    expect(set.probeSelectors).toEqual(['#root']);
  });
});

describe('detect: input limits', () => {
  it(`only looks at the first ${MAX_INPUT_CHARS} characters of any input`, () => {
    const r = rule('tail', { headers: [{ name: 'x-long', value: 'NEEDLE' }] });
    expect(
      ids([r], snap({ headers: { 'x-long': `${'a'.repeat(MAX_INPUT_CHARS)}NEEDLE` } })),
    ).toEqual([]);
    expect(
      ids([r], snap({ headers: { 'x-long': `${'a'.repeat(MAX_INPUT_CHARS - 6)}NEEDLE` } })),
    ).toEqual(['tail']);
  });

  it('stays fast on a hostile input against an accepted pattern', () => {
    const r = rule('a', { headers: [{ name: 'x', value: '^(a|b)*c$' }] });
    const set = loadRules([r]);
    const started = performance.now();
    detect(snap({ headers: { x: 'ab'.repeat(50_000) } }), set);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe('stripQuery', () => {
  it('removes query and fragment', () => {
    expect(stripQuery('https://a.com/x.js?v=1&email=a@b.c#f')).toBe('https://a.com/x.js');
    expect(stripQuery('https://a.com/x.js#f')).toBe('https://a.com/x.js');
    expect(stripQuery('https://a.com/x.js')).toBe('https://a.com/x.js');
  });
});
