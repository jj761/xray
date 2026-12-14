import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inRange, parseCidr, type ParsedIp, type Range } from './ip.js';

// The committed CDN lists (PLAN.md section 12.3): published address ranges per provider in
// data/cdn-ranges/*.txt, and networks (ASNs) that are CDN edges or anycast in data/cdn-asns.json.

export const GEO_DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');

export interface CdnRanges {
  provider: string;
  ranges: Range[];
}

export interface CdnLists {
  ranges: CdnRanges[];
  /** ASN to provider name. */
  asns: Map<number, string>;
}

/** Reads one range file: "# <Provider> address ranges." first, then comments and CIDRs. */
export function parseRangeFile(text: string): CdnRanges {
  const lines = text.split('\n').map((l) => l.trim());
  const title = /^# (.+) address ranges\.$/.exec(lines[0] ?? '');
  if (!title?.[1]) throw new Error('range file must start with "# <Provider> address ranges."');
  const ranges: Range[] = [];
  for (const line of lines) {
    if (line === '' || line.startsWith('#')) continue;
    const range = parseCidr(line);
    if (!range) throw new Error(`not a CIDR range: ${line}`);
    ranges.push(range);
  }
  return { provider: title[1], ranges };
}

export function loadCdnLists(dir = GEO_DATA_DIR): CdnLists {
  const rangeDir = join(dir, 'cdn-ranges');
  const ranges = readdirSync(rangeDir)
    .filter((f) => f.endsWith('.txt'))
    .sort()
    .map((f) => parseRangeFile(readFileSync(join(rangeDir, f), 'utf8')));
  const json = JSON.parse(readFileSync(join(dir, 'cdn-asns.json'), 'utf8')) as {
    asns: Array<{ asn: number; provider: string }>;
  };
  return { ranges, asns: new Map(json.asns.map((a) => [a.asn, a.provider])) };
}

/** The provider whose published ranges contain the address, or null. */
export function cdnByRange(ip: ParsedIp, lists: CdnLists): string | null {
  for (const list of lists.ranges) {
    if (list.ranges.some((r) => inRange(ip, r))) return list.provider;
  }
  return null;
}
