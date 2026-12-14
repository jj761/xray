import type { MxRecord } from 'node:dns';
import { describe, expect, it } from 'vitest';
import {
  DNS_RECORD_LIMITS,
  type DnsLookups,
  FakeDnsRecordReader,
  SystemDnsRecordReader,
} from './dns-records.js';

const missing = () => Promise.reject(Object.assign(new Error('no data'), { code: 'ENODATA' }));

function lookups(answers: {
  mx?: MxRecord[];
  txt?: string[][];
  ns?: string[];
  cname?: string[];
}): DnsLookups & { cnameAsked: string[] } {
  const cnameAsked: string[] = [];
  return {
    cnameAsked,
    resolveMx: () => (answers.mx ? Promise.resolve(answers.mx) : missing()),
    resolveTxt: () => (answers.txt ? Promise.resolve(answers.txt) : missing()),
    resolveNs: () => (answers.ns ? Promise.resolve(answers.ns) : missing()),
    resolveCname: (name: string) => {
      cnameAsked.push(name);
      return answers.cname ? Promise.resolve(answers.cname) : missing();
    },
  } as DnsLookups & { cnameAsked: string[] };
}

describe('SystemDnsRecordReader', () => {
  it('reads MX sorted by priority, joined TXT chunks, NS and the host CNAME', async () => {
    const resolver = lookups({
      mx: [
        { priority: 20, exchange: 'alt.mx.example' },
        { priority: 10, exchange: 'mx.example' },
      ],
      txt: [['v=spf1 include:', '_spf.example ~all']],
      ns: ['ns1.example'],
      cname: ['edge.cdn.example'],
    });
    const reader = new SystemDnsRecordReader({ resolver });
    expect(await reader.read('www.example.com', 'example.com')).toEqual([
      { type: 'MX', value: '10 mx.example' },
      { type: 'MX', value: '20 alt.mx.example' },
      { type: 'TXT', value: 'v=spf1 include:_spf.example ~all' },
      { type: 'NS', value: 'ns1.example' },
      { type: 'CNAME', value: 'edge.cdn.example' },
    ]);
    expect(resolver.cnameAsked).toEqual(['www.example.com']);
  });

  it('treats every failed lookup as no records and does not ask for a CNAME of the apex', async () => {
    const resolver = lookups({});
    const reader = new SystemDnsRecordReader({ resolver });
    expect(await reader.read('example.com', 'example.com')).toEqual([]);
    expect(resolver.cnameAsked).toEqual([]);
  });

  it('caps the number of records per type and the length of each value', async () => {
    const resolver = lookups({
      ns: Array.from({ length: 30 }, (_, i) => `ns${i}.example`),
      txt: [['x'.repeat(1000)]],
    });
    const records = await new SystemDnsRecordReader({ resolver }).read('a.example', 'a.example');
    expect(records.filter((r) => r.type === 'NS')).toHaveLength(DNS_RECORD_LIMITS.perType);
    expect(records.find((r) => r.type === 'TXT')?.value).toHaveLength(DNS_RECORD_LIMITS.valueChars);
  });

  it('reads the DMARC record under _dmarc and treats a failure as none', async () => {
    const asked: string[] = [];
    const resolver = {
      ...lookups({}),
      resolveTxt: (name: string) => {
        asked.push(name);
        return name === '_dmarc.a.example'
          ? Promise.resolve([['v=DMARC1; ', 'p=reject']])
          : missing();
      },
    } as DnsLookups;
    const reader = new SystemDnsRecordReader({ resolver });
    expect(await reader.dmarc('a.example')).toEqual(['v=DMARC1; p=reject']);
    expect(await reader.dmarc('b.example')).toEqual([]);
    expect(asked).toEqual(['_dmarc.a.example', '_dmarc.b.example']);
  });

  it('builds a node resolver when none is given', () => {
    expect(
      () => new SystemDnsRecordReader({ servers: ['127.0.0.1'], timeoutMs: 100 }),
    ).not.toThrow();
    expect(() => new SystemDnsRecordReader()).not.toThrow();
  });
});

describe('FakeDnsRecordReader', () => {
  it('returns the domain records, plus the host records when the host differs', async () => {
    const reader = new FakeDnsRecordReader({
      'example.com': [{ type: 'MX', value: '10 mx.example' }],
      'www.example.com': [{ type: 'CNAME', value: 'edge.example' }],
    });
    expect(await reader.read('www.example.com', 'example.com')).toHaveLength(2);
    expect(await reader.read('example.com', 'example.com')).toHaveLength(1);
    expect(await reader.read('other.org', 'other.org')).toEqual([]);
  });

  it('answers DMARC from _dmarc.<domain> entries', async () => {
    const reader = new FakeDnsRecordReader({
      '_dmarc.example.com': [{ type: 'TXT', value: 'v=DMARC1; p=none' }],
    });
    expect(await reader.dmarc('example.com')).toEqual(['v=DMARC1; p=none']);
    expect(await reader.dmarc('other.org')).toEqual([]);
  });
});
