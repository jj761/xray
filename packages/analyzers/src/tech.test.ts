import { loadRules } from '@xray/detect';
import { TechSectionSchema } from '@xray/shared';
import { sampleCapture, sampleRequest } from '@xray/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  buildTech,
  dnsForSnapshot,
  snapshotFromCapture,
  snapshotFromHeaders,
  SNAPSHOT_MAX_URLS,
} from './tech.js';

const rules = {
  ...loadRules([
    {
      id: 'nginx',
      name: 'nginx',
      category: 'server',
      website: 'https://nginx.org',
      signals: { headers: [{ name: 'server', value: '^nginx(?:/([\\d.]+))?', version: '$1' }] },
    },
    {
      id: 'gworkspace',
      name: 'Google Workspace',
      category: 'email',
      website: 'https://workspace.google.com',
      signals: { dns: [{ type: 'MX', pattern: 'google\\.com\\.?$' }] },
    },
    {
      id: 'appjs',
      name: 'App',
      category: 'misc',
      website: 'https://app.example',
      signals: { scriptSrc: [{ pattern: '^https://site\\.example/app\\.js$' }] },
    },
  ]),
  version: 'abc123',
  count: 3,
};

describe('snapshotFromCapture', () => {
  it('collects cookie names from every source, absolute script srcs and stripped request URLs', () => {
    const capture = sampleCapture();
    capture.finalUrl = 'https://site.example/';
    capture.document = { ...capture.document, setCookieNames: ['sid'] };
    capture.cookies = [{ ...capture.cookies[0]!, name: 'pref' }];
    capture.requests = [
      sampleRequest({
        url: 'https://cdn.example/a.js?v=1#x',
        responseHeaders: { 'set-cookie': 'a, b' },
      }),
      sampleRequest({ url: 'data:image/png;base64,xx' }),
    ];
    capture.dom = {
      ...capture.dom,
      scriptSrcs: ['/app.js?cache=2'],
      meta: [{ key: 'Generator', content: 'X' }],
    };
    capture.probe = { globals: { 'React.version': '18.3.1' }, selectors: { '#root': true } };
    const snap = snapshotFromCapture(capture, [{ type: 'MX', value: '1 aspmx.l.google.com.' }]);
    expect(snap.cookies).toEqual(['a', 'b', 'pref', 'sid']);
    expect(snap.scriptSrcs).toEqual(['https://site.example/app.js']);
    expect(snap.requestUrls).toEqual(['https://cdn.example/a.js']);
    expect(snap.meta).toEqual([{ key: 'generator', content: 'X' }]);
    expect(snap.jsGlobals).toEqual({ 'React.version': '18.3.1' });
    expect(snap.dns).toHaveLength(1);
  });

  it(`keeps at most ${SNAPSHOT_MAX_URLS} request URLs`, () => {
    const capture = sampleCapture();
    capture.requests = Array.from({ length: SNAPSHOT_MAX_URLS + 20 }, (_, i) =>
      sampleRequest({ url: `https://site.example/r${i}` }),
    );
    expect(snapshotFromCapture(capture, []).requestUrls).toHaveLength(SNAPSHOT_MAX_URLS);
  });
});

describe('dnsForSnapshot', () => {
  it('keeps SPF and MX whole, cuts verification tokens to the name, and drops other TXT', () => {
    expect(
      dnsForSnapshot([
        { type: 'MX', value: '1 aspmx.l.google.com.' },
        { type: 'TXT', value: 'v=spf1 include:_spf.google.com ~all' },
        { type: 'TXT', value: 'google-site-verification=abc123secret' },
        { type: 'TXT', value: 'Google-Site-Verification=other' },
        { type: 'TXT', value: 'MS=ms1234' },
        { type: 'TXT', value: 'some free text without a key' },
      ]),
    ).toEqual([
      { type: 'MX', value: '1 aspmx.l.google.com.' },
      { type: 'TXT', value: 'v=spf1 include:_spf.google.com ~all' },
      { type: 'TXT', value: 'google-site-verification' },
      { type: 'TXT', value: 'ms' },
    ]);
  });
});

describe('buildTech', () => {
  it('builds a valid section from the page, with evidence and the ruleset version', () => {
    const capture = sampleCapture();
    capture.finalUrl = 'https://site.example/';
    capture.document = { ...capture.document, headers: { server: 'nginx/1.25.3' } };
    capture.dom = { ...capture.dom, scriptSrcs: ['/app.js'] };
    const tech = buildTech(
      snapshotFromCapture(capture, [{ type: 'MX', value: '1 aspmx.l.google.com' }]),
      rules,
    );
    expect(TechSectionSchema.safeParse(tech).success).toBe(true);
    expect(tech).toMatchObject({
      basis: 'page',
      missingReason: null,
      rulesetVersion: 'abc123',
      ruleCount: 3,
    });
    expect(tech.technologies.map((t) => [t.id, t.version])).toEqual([
      ['gworkspace', null],
      ['appjs', null],
      ['nginx', '1.25.3'],
    ]);
    expect(tech.technologies.find((t) => t.id === 'nginx')?.evidence).toEqual([
      { type: 'header', detail: 'server: nginx/1.25.3' },
    ]);
  });

  it('says when only headers and DNS were available', () => {
    const tech = buildTech(
      snapshotFromHeaders('https://site.example/', { server: 'nginx' }, ['sid'], []),
      rules,
      {
        kind: 'headers_only',
        missingReason: 'timeout',
      },
    );
    expect(tech).toMatchObject({ basis: 'headers_only', missingReason: 'timeout' });
    expect(tech.technologies.map((t) => t.id)).toEqual(['nginx']);
    expect(TechSectionSchema.safeParse(tech).success).toBe(true);
  });
});
