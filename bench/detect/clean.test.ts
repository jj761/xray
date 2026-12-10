import type { SignalSnapshot } from '@xray/detect';
import { describe, expect, it } from 'vitest';
import { cleanFixture, redactAddresses } from './clean.js';

const snapshot = (over: Partial<SignalSnapshot> = {}): SignalSnapshot => ({
  url: 'https://site.example/',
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
/** A page that loaded something, so it is not excluded as empty. */
const loaded = {
  scriptSrcs: ['https://site.example/app.js'],
  requestUrls: ['https://site.example/', 'https://site.example/app.js'],
};

describe('cleanFixture', () => {
  it('drops headers that echo the visitor and redacts addresses elsewhere', () => {
    const f = cleanFixture({
      status: 'ok',
      detail: null,
      documentStatus: 200,
      extra: null,
      snapshot: snapshot({
        ...loaded,
        headers: {
          'akamai-request-bc': '[a=203.0.113.9,n=XX__CITY]',
          'x-forwarded-for': '203.0.113.9',
          via: '1.1 198.51.100.4 (proxy)',
          server: 'nginx',
        },
        meta: [{ key: 'client', content: 'you are 2001:db8:0:0:1:2:3:4' }],
        jsGlobals: { 'App.ip': '203.0.113.9', 'React.version': '18.3.1' },
      }),
    });
    expect(f.snapshot?.headers).toEqual({ via: '1.1 x.x.x.x (proxy)', server: 'nginx' });
    expect(f.snapshot?.meta[0]?.content).toBe('you are x:x:x:x');
    expect(f.snapshot?.jsGlobals).toEqual({ 'App.ip': 'x.x.x.x', 'React.version': '18.3.1' });
    expect(JSON.stringify(f)).not.toContain('203.0.113.9');
  });

  it('turns a 4xx or 5xx document into an http_error with no snapshot', () => {
    const f = cleanFixture({
      status: 'ok',
      detail: null,
      documentStatus: 403,
      extra: { links: [] },
      snapshot: snapshot(),
    });
    expect(f).toMatchObject({ status: 'http_error', detail: '403', snapshot: null, extra: null });
  });

  it('reclassifies a challenge the stored headers show', () => {
    const f = cleanFixture({
      status: 'ok',
      detail: null,
      documentStatus: 202,
      extra: null,
      snapshot: snapshot({ headers: { 'x-amzn-waf-action': 'challenge' } }),
    });
    expect(f).toMatchObject({ status: 'blocked_by_site', detail: 'AWS WAF', snapshot: null });
  });

  it('excludes a page that loaded nothing beyond its own document', () => {
    const f = cleanFixture({
      status: 'ok',
      detail: null,
      documentStatus: 200,
      extra: null,
      snapshot: snapshot({
        headers: { 'content-type': 'text/plain' },
        requestUrls: ['https://site.example/'],
      }),
    });
    expect(f).toMatchObject({ status: 'empty_page', detail: 'text/plain', snapshot: null });
  });

  it('leaves three part versions alone', () => {
    expect(redactAddresses('PHP/8.2.12')).toBe('PHP/8.2.12');
  });
});
