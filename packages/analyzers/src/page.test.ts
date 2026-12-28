import { sampleCapture, sampleRequest } from '@openhood/shared/testing';
import { describe, expect, it } from 'vitest';
import { siteOf, summarizePage } from './page.js';

describe('siteOf', () => {
  it.each([
    ['https://www.example.com/a', 'example.com'],
    ['https://a.b.example.co.uk/', 'example.co.uk'],
    ['http://EXAMPLE.com:8080/', 'example.com'],
    ['https://93.184.216.34/', '93.184.216.34'],
    ['not a url', null],
    ['data:text/plain,hi', null],
  ])('%s -> %s', (url, expected) => {
    expect(siteOf(url)).toBe(expected);
  });
});

describe('summarizePage', () => {
  it('adds up transfer bytes, counts requests and rounds the load time', () => {
    const s = summarizePage(sampleCapture());
    expect(s).toEqual({
      transferBytes: 1000 + 20_000 + 50_000 + 9_000,
      requestCount: 6,
      loadMs: 821,
      thirdPartyDomains: 2, // googletagmanager.com and gstatic.com; static.example.com is first party
      blockedRequests: 3, // 1 at the proxy, 2 in the browser
    });
  });

  it('compares against the final page, not the input, so a redirect to another domain is handled', () => {
    const s = summarizePage(
      sampleCapture({
        finalUrl: 'https://www.googletagmanager.com/',
      }),
    );
    // example.com and gstatic.com are third parties of googletagmanager.com
    expect(s.thirdPartyDomains).toBe(2);
  });

  it('keeps a missing load time missing', () => {
    const capture = sampleCapture();
    capture.milestones.loadMs = null;
    expect(summarizePage(capture).loadMs).toBeNull();
  });

  it('ignores non-web URLs when counting third parties', () => {
    const s = summarizePage(
      sampleCapture({ requests: [sampleRequest(), sampleRequest({ url: 'blob:https://x/1' })] }),
    );
    expect(s.thirdPartyDomains).toBe(0);
  });
});
