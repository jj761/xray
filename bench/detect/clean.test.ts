import type { SignalSnapshot } from '@openhood/detect';
import { describe, expect, it } from 'vitest';
import {
  cleanFixture,
  redactAddresses,
  withoutLocalGoogle,
  withoutLocalWords,
  withoutMediaName,
} from './clean.js';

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

  it('drops descriptive meta tags and keeps technical ones', () => {
    const f = cleanFixture({
      status: 'ok',
      detail: null,
      documentStatus: 200,
      extra: null,
      snapshot: snapshot({
        ...loaded,
        meta: [
          { key: 'description', content: 'About us' },
          { key: 'og:title', content: 'Home' },
          { key: 'generator', content: 'WordPress 6.5' },
        ],
      }),
    });
    expect(f.snapshot?.meta).toEqual([{ key: 'generator', content: 'WordPress 6.5' }]);
  });

  it('cuts image and video file names from request URLs but keeps pixels', () => {
    expect(withoutMediaName('https://site.example/media/team-photo.webp')).toBe(
      'https://site.example/media/',
    );
    expect(withoutMediaName('https://site.example/logo.svg?v=2')).toBe('https://site.example/');
    expect(withoutMediaName('https://pixel.example/g.gif')).toBe('https://pixel.example/g.gif');
    expect(withoutMediaName('https://site.example/app.js')).toBe('https://site.example/app.js');
  });

  it('reduces values that name the edge location serving the capture', () => {
    const f = cleanFixture({
      status: 'ok',
      detail: null,
      documentStatus: 200,
      extra: null,
      snapshot: snapshot({
        ...loaded,
        headers: {
          'cf-ray': 'a6795cd29dd51c2d-AMS',
          'x-served-by': 'cache-chi-kmdw8640070-CHI, cache-ams21000-AMS',
          'x-amz-cf-pop': 'AMS54-P1',
          'server-timing':
            'processing;dur=40, asn;desc="64500", edge;desc="AMS", country;desc="NL", dc;desc="aws-ams", host;desc="cp3050", ak_p; desc="1_389073505_2"',
          'x-edgescape-location': 'country_code=NL',
          server: 'BunnyCDN-AMS1-1250',
        },
      }),
    });
    expect(f.snapshot?.headers).toEqual({
      'cf-ray': 'a6795cd29dd51c2d-XXX',
      'x-served-by': 'cache-xxx, cache-xxx',
      'x-amz-cf-pop': 'XXX',
      'server-timing': 'processing;dur=40',
      server: 'BunnyCDN',
    });
  });

  it('keeps that a request went to Google but not to which country domain', () => {
    expect(withoutLocalGoogle('https://www.google.co.uk/pagead/1p-user-list/1/')).toBe(
      'https://www.google.xx/pagead/1p-user-list/1/',
    );
    expect(withoutLocalGoogle('https://www.google.de/ads/ga-audiences')).toBe(
      'https://www.google.xx/ads/ga-audiences',
    );
    expect(withoutLocalGoogle('https://www.google.com/recaptcha/api.js')).toBe(
      'https://www.google.com/recaptcha/api.js',
    );
  });

  it('replaces the local words as whole words anywhere in the fixture', () => {
    const words = [/(?<![a-z0-9])nl(?![a-z0-9])/gi];
    expect(
      withoutLocalWords(
        { finalUrl: 'https://nl.shop.example/en-nl', links: [{ href: '/NL/' }], only: 'online' },
        words,
      ),
    ).toEqual({
      finalUrl: 'https://xx.shop.example/en-xx',
      links: [{ href: '/xx/' }],
      only: 'online',
    });
  });

  it('leaves three part versions alone', () => {
    expect(redactAddresses('PHP/8.2.12')).toBe('PHP/8.2.12');
  });
});
