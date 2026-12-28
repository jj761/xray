import { createNetContext } from '@openhood/netguard';
import { FakeResolver } from '@openhood/netguard/testing';
import { describe, expect, it } from 'vitest';
import { phoneUserAgent, scannerSuffix } from './browser/flags.js';
import { checkBrowserUrl } from './browser/route-guard.js';
import {
  failReasonForNetError,
  remoteIpFor,
  storeHeaders,
  tunnelFailReason,
  usedBytesFromRanges,
} from './record.js';

const ctx = (testAllow?: { address: string; port: number }) =>
  createNetContext({
    resolver: new FakeResolver({}),
    testAllow,
    env: { NODE_ENV: 'test' },
  });

describe('checkBrowserUrl (defense layer 1)', () => {
  it.each([
    'https://example.com/',
    'http://example.com:8080/x',
    'wss://example.com/socket',
    'data:image/png;base64,AAAA',
    'blob:https://example.com/1',
    'about:blank',
    'https://93.184.216.34/',
    'http://internal.example/', // names are judged by the proxy, which does the DNS
  ])('lets %s through', (url) => {
    expect(checkBrowserUrl(url, ctx())).toEqual({ ok: true });
  });

  it.each([
    ['http://127.0.0.1/', 'blocked_address'],
    ['http://169.254.169.254/latest/meta-data/', 'blocked_address'],
    ['http://[::1]/', 'blocked_address'],
    ['http://[::ffff:127.0.0.1]/', 'blocked_address'],
    ['http://10.0.0.1/', 'blocked_address'],
    ['http://2130706433/', 'blocked_address'], // normalized to 127.0.0.1 by the URL parser
    ['ws://192.168.1.1/', 'blocked_address'],
    ['http://example.com:6379/', 'bad_port'],
    ['http://127.0.0.1:6379/', 'bad_port'],
    ['file:///etc/passwd', 'bad_scheme'],
    ['ftp://example.com/', 'bad_scheme'],
    ['chrome://settings', 'bad_scheme'],
    ['http://user:pw@example.com/', 'credentials'],
    ['not a url', 'bad_url'],
  ])('blocks %s with %s', (url, reason) => {
    expect(checkBrowserUrl(url, ctx())).toEqual({ ok: false, reason });
  });

  it('lets the test origin through only on its own port', () => {
    const c = ctx({ address: '127.0.0.1', port: 45678 });
    expect(checkBrowserUrl('http://127.0.0.1:45678/', c).ok).toBe(true);
    expect(checkBrowserUrl('http://127.0.0.1/', c).ok).toBe(false);
  });

  it('lets a bench farm address through on port 80 only', () => {
    const c = createNetContext({
      resolver: new FakeResolver({}),
      benchAllow: { network: '172.31.250.0/24' },
      env: { NODE_ENV: 'test' },
    });
    expect(checkBrowserUrl('http://172.31.250.10/', c).ok).toBe(true);
    expect(checkBrowserUrl('https://172.31.250.10/', c)).toEqual({
      ok: false,
      reason: 'blocked_address',
    });
    expect(checkBrowserUrl('http://172.31.251.10/', c)).toEqual({
      ok: false,
      reason: 'blocked_address',
    });
    expect(checkBrowserUrl('http://127.0.0.1/', c)).toEqual({
      ok: false,
      reason: 'blocked_address',
    });
  });
});

describe('remoteIpFor', () => {
  it('uses the pinned answer of the hostname, so every request to one host has one address', () => {
    const c = ctx();
    c.pinned.set('www.example.com', '93.184.216.34');
    expect(remoteIpFor('https://WWW.example.com/a.js', c, true)).toBe('93.184.216.34');
    expect(remoteIpFor('https://www.example.com/b.css', c, true)).toBe('93.184.216.34');
  });

  it('has no address for requests that never reached the network or for unknown hosts', () => {
    const c = ctx();
    c.pinned.set('www.example.com', '93.184.216.34');
    expect(remoteIpFor('https://www.example.com/', c, false)).toBeNull();
    expect(remoteIpFor('https://other.example/', c, true)).toBeNull();
    expect(remoteIpFor('nonsense', c, true)).toBeNull();
  });

  it('returns the literal for IP hosts', () => {
    expect(remoteIpFor('https://93.184.216.34/', ctx(), true)).toBe('93.184.216.34');
    expect(remoteIpFor('https://[2606:2800:220:1::]/', ctx(), true)).toBe('2606:2800:220:1::');
  });
});

describe('failReasonForNetError', () => {
  it.each([
    ['net::ERR_TIMED_OUT at https://x/', 'timeout'],
    ['Timeout 25000ms exceeded.', 'timeout'],
    ['net::ERR_CERT_AUTHORITY_INVALID', 'tls_error'],
    ['net::ERR_TUNNEL_CONNECTION_FAILED', 'unsafe_target'],
    ['net::ERR_BLOCKED_BY_CLIENT', 'unsafe_target'],
    ['net::ERR_NAME_NOT_RESOLVED', 'dns_error'],
    ['net::ERR_CONNECTION_REFUSED', 'connect_error'],
    ['net::ERR_EMPTY_RESPONSE', 'connect_error'],
    ['net::ERR_TOO_MANY_REDIRECTS', 'too_many_redirects'],
    ['Target crashed', 'internal_error'],
    ['page.goto: Browser closed', 'internal_error'],
    ['net::ERR_INVALID_RESPONSE', 'http_error'],
  ])('%s -> %s', (message, reason) => {
    expect(failReasonForNetError(message)).toBe(reason);
  });
});

describe('storeHeaders', () => {
  it('lowercases, truncates and keeps only cookie names from Set-Cookie', () => {
    const out = storeHeaders({
      'Content-Type': 'text/html',
      'Set-Cookie': 'session=SECRET; HttpOnly\ntracker=ALSO_SECRET; Path=/',
      'X-Long': 'a'.repeat(1000),
    });
    expect(out['content-type']).toBe('text/html');
    expect(out['set-cookie']).toBe('session, tracker');
    expect(JSON.stringify(out)).not.toContain('SECRET');
    expect(out['x-long']).toHaveLength(300);
  });

  it('keeps at most 60 headers', () => {
    const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`h${i}`, 'v']));
    expect(Object.keys(storeHeaders(many))).toHaveLength(60);
  });
});

describe('usedBytesFromRanges', () => {
  it('lets inner ranges override the outer function range', () => {
    // A 100 byte script that ran, with a 30 byte block inside it that never ran.
    expect(
      usedBytesFromRanges(100, [
        { startOffset: 0, endOffset: 100, count: 1 },
        { startOffset: 20, endOffset: 50, count: 0 },
      ]),
    ).toBe(70);
  });

  it('handles a script that never ran, an empty script and out of range offsets', () => {
    expect(usedBytesFromRanges(50, [{ startOffset: 0, endOffset: 50, count: 0 }])).toBe(0);
    expect(usedBytesFromRanges(0, [])).toBe(0);
    expect(usedBytesFromRanges(10, [{ startOffset: -5, endOffset: 500, count: 3 }])).toBe(10);
  });
});

describe('phoneUserAgent', () => {
  it('keeps the browser version and the scanner identity', () => {
    const desktop = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.8154.6 Safari/537.36 ${scannerSuffix('openhood.test')}`;
    const phone = phoneUserAgent(desktop);
    expect(phone).toContain('Android');
    expect(phone).toContain('HeadlessChrome/159.0.8154.6 Mobile');
    expect(phone).toMatch(/OpenhoodScanner\/1\.0 \(\+https:\/\/openhood\.test\/scanner\)$/);
  });
});

describe('tunnelFailReason', () => {
  const d = (allowed: boolean, reason?: string) => ({
    at: 0,
    kind: 'connect' as const,
    host: 'site.example',
    port: 443,
    allowed,
    ...(reason ? { reason } : {}),
  });

  it('reads the reason from the proxy decision for the failing connection', () => {
    expect(tunnelFailReason([d(false, 'dns_failed')])).toBe('dns_error');
    expect(tunnelFailReason([d(false, 'blocked_address')])).toBe('unsafe_target');
    expect(tunnelFailReason([d(false, 'budget_requests')])).toBe('budget_exceeded');
    expect(tunnelFailReason([d(false, 'denylisted')])).toBe('denylisted');
  });

  it('calls an admitted connection that failed a connection error', () => {
    expect(tunnelFailReason([d(false, 'blocked_address'), d(true)])).toBe('connect_error');
  });

  it('stays unsafe_target when the proxy saw nothing', () => {
    expect(tunnelFailReason([])).toBe('unsafe_target');
  });
});
