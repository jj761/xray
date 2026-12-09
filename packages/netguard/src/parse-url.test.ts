import { describe, expect, it } from 'vitest';
import { parseScanUrl, type RejectReason } from './parse-url.js';

const reason = (input: string, opts?: Parameters<typeof parseScanUrl>[1]): RejectReason | 'OK' => {
  const r = parseScanUrl(input, opts);
  return r.ok ? 'OK' : r.error;
};

describe('parseScanUrl: accepted input', () => {
  it('adds https when there is no scheme', () => {
    const r = parseScanUrl('example.com');
    expect(r).toEqual({
      ok: true,
      value: {
        url: 'https://example.com/',
        protocol: 'https:',
        hostname: 'example.com',
        port: 443,
      },
    });
  });

  it('keeps http and the query string, and drops the fragment', () => {
    const r = parseScanUrl('http://Example.COM/a?b=1#frag');
    expect(r.ok && r.value.url).toBe('http://example.com/a?b=1');
    expect(r.ok && r.value.port).toBe(80);
  });

  it.each([80, 443, 8080, 8443])('accepts port %i', (port) => {
    expect(reason(`https://example.com:${port}/`)).toBe('OK');
  });

  it('removes one trailing dot from the host', () => {
    const r = parseScanUrl('https://example.com./');
    expect(r.ok && r.value.hostname).toBe('example.com');
    expect(r.ok && r.value.url).toBe('https://example.com/');
  });

  it('accepts a host with an explicit port and no scheme', () => {
    const r = parseScanUrl('example.com:8443');
    expect(r.ok && r.value.port).toBe(8443);
  });

  it('trims surrounding whitespace', () => {
    expect(reason('  example.com  ')).toBe('OK');
  });

  it('accepts internationalized names as punycode', () => {
    const r = parseScanUrl('https://bücher.example/');
    expect(r.ok && r.value.hostname).toBe('xn--bcher-kva.example');
  });
});

describe('parseScanUrl: limits and characters', () => {
  it('rejects a URL longer than 2048 characters', () => {
    expect(reason(`https://example.com/${'a'.repeat(2048)}`)).toBe('too_long');
  });

  it('accepts a URL of exactly 2048 characters', () => {
    const base = 'https://example.com/';
    expect(reason(base + 'a'.repeat(2048 - base.length))).toBe('OK');
  });

  it.each(['', '   ', 'exam ple.com', 'exa\tmple.com', 'example.com\u0000', 'a\u007fb.com'])(
    'rejects %j as invalid characters',
    (input) => {
      expect(reason(input)).toBe('invalid_characters');
    },
  );
  it('rejects an unparseable URL', () => {
    expect(reason('https://')).toBe('invalid_url');
    expect(reason('http://exa[mple.com')).toBe('invalid_url');
  });
});

describe('parseScanUrl: scheme, credentials, port', () => {
  it.each([
    'file:///etc/passwd',
    'gopher://127.0.0.1:6379/_PING',
    'ftp://example.com/',
    'data:text/html,hello',
    'javascript:alert(1)',
    'ws://example.com/',
    'wss://example.com/',
    'mailto:a@example.com',
    'blob:https://example.com/abc',
  ])('rejects the scheme in %s', (input) => {
    expect(reason(input)).toBe('bad_scheme');
  });

  it('rejects credentials', () => {
    expect(reason('https://user:pass@example.com/')).toBe('credentials');
    expect(reason('https://user@example.com/')).toBe('credentials');
  });

  it.each([6379, 22, 25, 3306, 5432, 9000, 8000, 81])('rejects port %i', (port) => {
    expect(reason(`https://example.com:${port}/`)).toBe('bad_port');
  });

  it('accepts an extra port only when the caller allows it', () => {
    expect(reason('http://example.com:4500/')).toBe('bad_port');
    expect(reason('http://example.com:4500/', { extraAllowedPorts: [4500] })).toBe('OK');
  });
});

describe('parseScanUrl: IP literals in every spelling', () => {
  it.each([
    'http://127.0.0.1',
    'http://127.1',
    'http://0.0.0.0',
    'http://2130706433',
    'http://0x7f000001',
    'http://0177.0.0.1',
    'http://0x7f.1',
    'http://0x7f.0.0.1',
    'http://169.254.169.254/latest/meta-data/',
    'http://8.8.8.8/',
    'http://[::1]',
    'http://[::1]:8080/',
    'http://[::ffff:127.0.0.1]',
    'http://[::ffff:7f00:1]',
    'http://[64:ff9b::a9fe:a9fe]',
    'http://[2606:4700:4700::1111]/',
    'https://[fd00:ec2::254]/',
  ])('rejects %s', (input) => {
    expect(['ip_literal', 'invalid_url']).toContain(reason(input));
  });
});

describe('parseScanUrl: hostnames', () => {
  it.each([
    'http://localhost',
    'http://LOCALHOST.',
    'http://localhost:8080',
    'http://foo.localhost',
    'http://a.b.localhost/',
    'http://printer.local',
    'http://db.internal',
    'http://metadata.google.internal',
    'http://router.home.arpa',
    'http://nas.lan',
    'http://intranet',
    'http://example',
  ])('rejects %s', (input) => {
    expect(reason(input)).toBe('bad_hostname');
  });

  it('does not reject names that merely contain a banned word', () => {
    expect(reason('https://notlocalhost.com/')).toBe('OK');
    expect(reason('https://my-local.com/')).toBe('OK');
  });

  it('rejects the denylisted domain and its subdomains, but not lookalikes', () => {
    const denylist = new Set(['blocked.com']);
    expect(reason('https://blocked.com/', { denylist })).toBe('denylisted');
    expect(reason('https://www.blocked.com/', { denylist })).toBe('denylisted');
    expect(reason('https://a.b.blocked.com/', { denylist })).toBe('denylisted');
    expect(reason('https://notblocked.com/', { denylist })).toBe('OK');
    expect(reason('https://blocked.com.evil.org/', { denylist })).toBe('OK');
  });
});
