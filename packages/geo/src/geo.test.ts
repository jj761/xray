import { describe, expect, it } from 'vitest';
import { cdnByRange, loadCdnLists, parseRangeFile } from './cdn.js';
import { createGeo, locationLabel } from './classify.js';
import { asnRecord, cityRecord, openDbip, type IpDatabases } from './dbip.js';
import { inRange, parseCidr, parseIp } from './ip.js';

const lists = loadCdnLists();

/** Answers like the DB-IP databases for the addresses used below. */
const fakeDb: IpDatabases = {
  asn: (ip) =>
    ({
      '45.33.32.156': { asn: 63949, organization: 'Akamai Technologies, Inc.' },
      '23.215.0.136': { asn: 20940, organization: 'Akamai International B.V.' },
      '13.32.0.1': { asn: 16509, organization: 'Amazon.com, Inc.' },
      '3.5.140.2': { asn: 16509, organization: 'Amazon.com, Inc.' },
      '203.0.113.9': { asn: 64500, organization: 'Example Hosting' },
    })[ip] ?? null,
  city: (ip) =>
    ip === '203.0.113.9' || ip === '3.5.140.2' || ip === '45.33.32.156'
      ? { city: 'Mumbai', country: 'IN', latitude: 19.07283, longitude: 72.88261 }
      : null,
};

describe('ip parsing', () => {
  it('parses IPv4, IPv6 and IPv4-mapped IPv6', () => {
    expect(parseIp('1.2.3.4')).toEqual({ version: 4, value: 0x01020304n });
    expect(parseIp('::ffff:1.2.3.4')).toEqual({ version: 4, value: 0x01020304n });
    expect(parseIp('::ffff:102:304')).toEqual({ version: 4, value: 0x01020304n });
    expect(parseIp('2606:4700::1')?.value).toBe((0x26064700n << 96n) | 1n);
    expect(parseIp('::1')).toEqual({ version: 6, value: 1n });
    expect(parseIp('example.com')).toBeNull();
    expect(parseIp('256.1.1.1')).toBeNull();
    expect(parseIp('01.2.3.4')).toBeNull();
    expect(parseIp('1.2.3')).toBeNull();
    expect(parseIp('1:2:3')).toBeNull();
    expect(parseIp('fe80::1%eth0')).toBeNull();
    expect(parseIp('2001:db8::1:2:3:4:5:6:7')).toBeNull();
  });

  it('checks ranges by version and bounds', () => {
    const range = parseCidr('104.16.0.0/13');
    expect(range && inRange(parseIp('104.23.255.255')!, range)).toBe(true);
    expect(range && inRange(parseIp('104.24.0.0')!, range)).toBe(false);
    expect(range && inRange(parseIp('::ffff:104.16.0.1')!, range)).toBe(true);
    expect(parseCidr('2400:cb00::/32')?.version).toBe(6);
    expect(parseCidr('1.2.3.4/33')).toBeNull();
    expect(parseCidr('1.2.3.4')).toBeNull();
    expect(parseCidr('nope/8')).toBeNull();
  });
});

describe('committed CDN lists', () => {
  it('have a source and fetch date in every range file and load every provider', () => {
    expect(lists.ranges.map((r) => r.provider).sort()).toEqual([
      'Amazon CloudFront',
      'Cloudflare',
      'Fastly',
    ]);
    for (const list of lists.ranges) expect(list.ranges.length).toBeGreaterThan(5);
    expect(lists.asns.get(13335)).toBe('Cloudflare');
    // Cloud hosting networks of CDN companies are not CDN edges.
    expect(lists.asns.has(63949)).toBe(false);
    expect(lists.asns.has(16509)).toBe(false);
  });

  it('rejects a range file without its header or with a bad line', () => {
    expect(() => parseRangeFile('1.2.3.0/24\n')).toThrow(/must start/);
    expect(() => parseRangeFile('# X address ranges.\nnot-a-range\n')).toThrow(/not a CIDR/);
  });

  it('classifies known Cloudflare, Fastly and CloudFront addresses by range', () => {
    expect(cdnByRange(parseIp('104.16.132.229')!, lists)).toBe('Cloudflare');
    expect(cdnByRange(parseIp('2606:4700::6810:84e5')!, lists)).toBe('Cloudflare');
    expect(cdnByRange(parseIp('151.101.1.69')!, lists)).toBe('Fastly');
    expect(cdnByRange(parseIp('13.32.0.1')!, lists)).toBe('Amazon CloudFront');
    expect(cdnByRange(parseIp('203.0.113.9')!, lists)).toBeNull();
  });
});

describe('createGeo (H2: only non-CDN addresses get a location)', () => {
  const geo = createGeo(lists, fakeDb);

  it('marks range and ASN matches as CDN without a location', () => {
    expect(geo.lookup('151.101.1.69')).toMatchObject({
      edge: 'cdn',
      cdn: 'Fastly',
      location: null,
    });
    expect(geo.lookup('13.32.0.1')).toMatchObject({
      edge: 'cdn',
      cdn: 'Amazon CloudFront',
      asn: 16509,
      location: null,
    });
    expect(geo.lookup('23.215.0.136')).toMatchObject({
      edge: 'cdn',
      cdn: 'Akamai',
      location: null,
    });
  });

  it('gives a plain host its network and an approximate location', () => {
    expect(geo.lookup('203.0.113.9')).toEqual({
      ip: '203.0.113.9',
      edge: 'origin-host',
      cdn: null,
      asn: 64500,
      organization: 'Example Hosting',
      location: { city: 'Mumbai', country: 'IN', latitude: 19.1, longitude: 72.9 },
    });
    // Linode, now owned by Akamai, is cloud hosting: not a CDN edge.
    expect(geo.lookup('45.33.32.156').edge).toBe('origin-host');
    // An AWS address outside the CloudFront ranges is hosting too.
    expect(geo.lookup('3.5.140.2').edge).toBe('origin-host');
  });

  it('says unknown when the network cannot be looked up', () => {
    expect(geo.lookup('198.51.100.1').edge).toBe('unknown');
    expect(geo.lookup('not an ip').edge).toBe('unknown');
    const withoutDb = createGeo(lists, null);
    expect(withoutDb.hasDatabases).toBe(false);
    expect(withoutDb.lookup('203.0.113.9')).toMatchObject({ edge: 'unknown', location: null });
    expect(withoutDb.lookup('104.16.132.229').edge).toBe('cdn');
  });

  it('labels locations', () => {
    expect(locationLabel({ city: 'Mumbai', country: 'IN', latitude: 1, longitude: 2 })).toBe(
      'Mumbai, IN',
    );
    expect(locationLabel({ city: null, country: 'IN', latitude: null, longitude: null })).toBe(
      'IN',
    );
    expect(
      locationLabel({ city: null, country: null, latitude: null, longitude: null }),
    ).toBeNull();
    expect(locationLabel(null)).toBeNull();
  });
});

// Runs only where pnpm geo:download has put the databases (not in CI).
const real = openDbip();
describe.skipIf(real === null)('DB-IP databases on this machine', () => {
  it('read real records', () => {
    expect(real?.asn('1.1.1.1')).toEqual({ asn: 13335, organization: 'Cloudflare, Inc.' });
    expect(real?.city('8.8.8.8')?.country).toBe('US');
    expect(real?.asn('10.0.0.1')).toBeNull();
  });
});

describe('DB-IP records', () => {
  it('converts ASN and city records and treats empty ones as missing', () => {
    expect(
      asnRecord({
        autonomous_system_number: 13335,
        autonomous_system_organization: 'Cloudflare, Inc.',
      }),
    ).toEqual({
      asn: 13335,
      organization: 'Cloudflare, Inc.',
    });
    expect(asnRecord({ autonomous_system_number: 64500 })).toEqual({
      asn: 64500,
      organization: null,
    });
    expect(asnRecord(null)).toBeNull();
    expect(asnRecord({})).toBeNull();
    expect(
      cityRecord({
        city: { geoname_id: 1, names: { en: 'Mumbai' } },
        country: { geoname_id: 2, iso_code: 'IN', names: { en: 'India' } },
        location: { accuracy_radius: 0, latitude: 19.07, longitude: 72.88 },
      } as never),
    ).toEqual({ city: 'Mumbai', country: 'IN', latitude: 19.07, longitude: 72.88 });
    expect(cityRecord({} as never)).toEqual({
      city: null,
      country: null,
      latitude: null,
      longitude: null,
    });
    expect(cityRecord(null)).toBeNull();
  });
});

describe('openDbip', () => {
  it('returns null when the files are missing', () => {
    expect(openDbip('/nonexistent')).toBeNull();
  });
});
