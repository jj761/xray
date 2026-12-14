// IP addresses and CIDR ranges as numbers, so a range check is two comparisons. IPv4-mapped
// IPv6 addresses (::ffff:1.2.3.4) are treated as the IPv4 address.

export interface ParsedIp {
  version: 4 | 6;
  value: bigint;
}

function v4(ip: string): bigint {
  return ip.split('.').reduce((acc, part) => (acc << 8n) | BigInt(Number(part)), 0n);
}

function v6(ip: string): bigint {
  let text = ip;
  // A trailing dotted IPv4 part (::ffff:1.2.3.4) is two groups.
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted?.[1]) {
    const n = v4(dotted[1]);
    text = `${text.slice(0, -dotted[1].length)}${(n >> 16n).toString(16)}:${(n & 0xffffn).toString(16)}`;
  }
  const [head = '', tail] = text.split('::');
  const groups = (s: string) => (s === '' ? [] : s.split(':'));
  const left = groups(head);
  const right = tail === undefined ? [] : groups(tail);
  const zeros = 8 - left.length - right.length;
  const all = [...left, ...Array<string>(tail === undefined ? 0 : zeros).fill('0'), ...right];
  return all.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g, 16)), 0n);
}

const OCTET = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = new RegExp(`^${OCTET}\\.${OCTET}\\.${OCTET}\\.${OCTET}$`);

/** IPv6 syntax check, by the WHATWG URL parser (no network involved). */
function isIpv6(ip: string): boolean {
  if (!/^[0-9a-f:.]+$/i.test(ip) || !ip.includes(':')) return false;
  try {
    return new URL(`http://[${ip}]/`).hostname.startsWith('[');
  } catch {
    return false;
  }
}

/** Null for anything that is not an IPv4 or IPv6 address. */
export function parseIp(ip: string): ParsedIp | null {
  if (IPV4.test(ip)) return { version: 4, value: v4(ip) };
  if (isIpv6(ip)) {
    const value = v6(ip);
    if (value >> 32n === 0xffffn) return { version: 4, value: value & 0xffffffffn };
    return { version: 6, value };
  }
  return null;
}

export interface Range {
  version: 4 | 6;
  first: bigint;
  last: bigint;
}

export function parseCidr(cidr: string): Range | null {
  const [address = '', bitsText] = cidr.split('/');
  const ip = parseIp(address);
  if (!ip || bitsText === undefined || !/^\d+$/.test(bitsText)) return null;
  const width = ip.version === 4 ? 32 : 128;
  const bits = Number(bitsText);
  if (bits > width) return null;
  const hostBits = BigInt(width - bits);
  const first = (ip.value >> hostBits) << hostBits;
  return { version: ip.version, first, last: first + (1n << hostBits) - 1n };
}

export function inRange(ip: ParsedIp, range: Range): boolean {
  return ip.version === range.version && ip.value >= range.first && ip.value <= range.last;
}
