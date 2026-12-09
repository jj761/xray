import { describe, expect, it } from 'vitest';
import { isPublicAddress } from './ip-policy.js';

const blocked = (ip: string) => isPublicAddress(ip).ok === false;

describe('isPublicAddress: IPv4 ranges', () => {
  // [cidr, first address, last address]; the addresses just outside must be allowed.
  const ranges: Array<[string, string, string]> = [
    ['0.0.0.0/8', '0.0.0.0', '0.255.255.255'],
    ['10.0.0.0/8', '10.0.0.0', '10.255.255.255'],
    ['100.64.0.0/10', '100.64.0.0', '100.127.255.255'],
    ['127.0.0.0/8', '127.0.0.0', '127.255.255.255'],
    ['169.254.0.0/16', '169.254.0.0', '169.254.255.255'],
    ['172.16.0.0/12', '172.16.0.0', '172.31.255.255'],
    ['192.0.0.0/24', '192.0.0.0', '192.0.0.255'],
    ['192.0.2.0/24', '192.0.2.0', '192.0.2.255'],
    ['192.88.99.0/24', '192.88.99.0', '192.88.99.255'],
    ['192.168.0.0/16', '192.168.0.0', '192.168.255.255'],
    ['198.18.0.0/15', '198.18.0.0', '198.19.255.255'],
    ['198.51.100.0/24', '198.51.100.0', '198.51.100.255'],
    ['203.0.113.0/24', '203.0.113.0', '203.0.113.255'],
    ['224.0.0.0/4', '224.0.0.0', '239.255.255.255'],
    ['240.0.0.0/4', '240.0.0.0', '255.255.255.254'],
    ['255.255.255.255/32', '255.255.255.255', '255.255.255.255'],
  ];

  it.each(ranges)('blocks the first and last address of %s', (_cidr, first, last) => {
    expect(blocked(first)).toBe(true);
    expect(blocked(last)).toBe(true);
  });

  it.each([
    '9.255.255.255',
    '11.0.0.0',
    '100.63.255.255',
    '100.128.0.0',
    '126.255.255.255',
    '128.0.0.0',
    '169.253.255.255',
    '169.255.0.0',
    '172.15.255.255',
    '172.32.0.0',
    '192.167.255.255',
    '192.169.0.0',
    '198.17.255.255',
    '198.20.0.0',
    '223.255.255.255',
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
  ])('allows %s', (ip) => {
    expect(isPublicAddress(ip)).toEqual({ ok: true });
  });

  it('names the metadata address in the refusal reason', () => {
    const v = isPublicAddress('169.254.169.254');
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain('metadata');
  });

  it('blocks the Alibaba metadata address', () => {
    expect(blocked('100.100.100.200')).toBe(true);
  });
});

describe('isPublicAddress: IPv6 ranges', () => {
  it.each([
    '::',
    '::1',
    'fc00::1',
    'fd00:ec2::254',
    'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    'fe80::1',
    'febf::1',
    'ff02::1',
    '100::1',
    '2001:db8::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '2002:c000:204::1',
    '64:ff9b:1::1',
    '4000::1', // outside 2000::/3
    '1::1',
  ])('blocks %s', (ip) => {
    expect(blocked(ip)).toBe(true);
  });

  it.each(['2606:4700:4700::1111', '2001:4860:4860::8888', '2a00:1450:4009:81f::200e'])(
    'allows %s',
    (ip) => {
      expect(isPublicAddress(ip)).toEqual({ ok: true });
    },
  );
});

describe('isPublicAddress: embedded IPv4', () => {
  it.each([
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.1.2.3',
    '::ffff:169.254.169.254',
    '::ffff:a9fe:a9fe',
    '::ffff:192.168.0.1',
    '64:ff9b::a9fe:a9fe',
    '64:ff9b::127.0.0.1',
    '::127.0.0.1',
    '::10.0.0.1',
    '::a9fe:a9fe',
  ])('blocks %s', (ip) => {
    expect(blocked(ip)).toBe(true);
  });

  it('applies the IPv4 rules to a public mapped address', () => {
    expect(isPublicAddress('::ffff:8.8.8.8')).toEqual({ ok: true });
  });
});

describe('isPublicAddress: malformed input', () => {
  it.each(['', 'localhost', '127.1', '0x7f.1', '2130706433', '1.2.3', 'example.com', '[::1]'])(
    'refuses %j because it is not a canonical IP literal',
    (ip) => {
      expect(blocked(ip)).toBe(true);
    },
  );
});
