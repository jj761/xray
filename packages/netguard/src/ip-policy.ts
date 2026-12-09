import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

// The IP policy (PLAN.md section 6.2). Every address we might connect to goes through
// isPublicAddress. The lists below are the single place where blocked ranges are defined.

export type IpVerdict = { ok: true } | { ok: false; reason: string };

// IPv4 ranges that are never public internet hosts. One comment per range.
const V4_BLOCKED: ReadonlyArray<readonly [cidr: string, why: string]> = [
  // "This network". On Linux, connecting to 0.0.0.0 reaches the local machine.
  ['0.0.0.0/8', 'this network (0.0.0.0 reaches localhost on Linux)'],
  // RFC 1918 private space.
  ['10.0.0.0/8', 'private network (RFC 1918)'],
  // Carrier-grade NAT. Includes 100.100.100.200, the Alibaba Cloud metadata service.
  ['100.64.0.0/10', 'carrier-grade NAT (includes Alibaba Cloud metadata 100.100.100.200)'],
  // Loopback: the machine running the scanner.
  ['127.0.0.0/8', 'loopback'],
  // Link-local. Includes 169.254.169.254, the AWS, GCP and Azure metadata service.
  ['169.254.0.0/16', 'link-local (includes cloud metadata 169.254.169.254)'],
  // RFC 1918 private space.
  ['172.16.0.0/12', 'private network (RFC 1918)'],
  // IETF protocol assignments.
  ['192.0.0.0/24', 'IETF protocol assignments'],
  // Documentation range TEST-NET-1.
  ['192.0.2.0/24', 'documentation (TEST-NET-1)'],
  // Deprecated 6to4 relay anycast.
  ['192.88.99.0/24', '6to4 relay anycast (deprecated)'],
  // RFC 1918 private space.
  ['192.168.0.0/16', 'private network (RFC 1918)'],
  // Network benchmarking.
  ['198.18.0.0/15', 'network benchmarking'],
  // Documentation range TEST-NET-2.
  ['198.51.100.0/24', 'documentation (TEST-NET-2)'],
  // Documentation range TEST-NET-3.
  ['203.0.113.0/24', 'documentation (TEST-NET-3)'],
  // Multicast.
  ['224.0.0.0/4', 'multicast'],
  // Reserved (class E).
  ['240.0.0.0/4', 'reserved'],
  // Limited broadcast.
  ['255.255.255.255/32', 'broadcast'],
];

// IPv6 ranges that are never public internet hosts.
const V6_BLOCKED: ReadonlyArray<readonly [cidr: string, why: string]> = [
  // Unspecified address.
  ['::/128', 'unspecified address'],
  // Loopback.
  ['::1/128', 'loopback'],
  // Unique local addresses. Includes fd00:ec2::254, the AWS IPv6 metadata service.
  ['fc00::/7', 'unique local (includes AWS IPv6 metadata fd00:ec2::254)'],
  // Link-local.
  ['fe80::/10', 'link-local'],
  // Multicast.
  ['ff00::/8', 'multicast'],
  // Discard-only prefix.
  ['100::/64', 'discard-only'],
  // Documentation range.
  ['2001:db8::/32', 'documentation'],
  // Teredo tunnelling: embeds addresses we cannot inspect.
  ['2001::/32', 'Teredo tunnel'],
  // 6to4 tunnelling: embeds an IPv4 address we do not follow.
  ['2002::/16', '6to4 tunnel'],
  // Local-use NAT64 prefix (RFC 8215).
  ['64:ff9b:1::/48', 'local-use NAT64'],
];

// Only global unicast IPv6 (2000::/3) is allocated to public hosts today. Anything else is
// refused. This is stricter than "not in the block list" on purpose.
const V6_GLOBAL_UNICAST = ipaddr.parseCIDR('2000::/3');

const parseList = (list: ReadonlyArray<readonly [string, string]>) =>
  list.map(([cidr, why]) => ({ range: ipaddr.parseCIDR(cidr), why }));

const v4Blocked = parseList(V4_BLOCKED);
const v6Blocked = parseList(V6_BLOCKED);

function checkV4(addr: ipaddr.IPv4): IpVerdict {
  // Our own list first, because its reasons are more specific than ipaddr.js range names.
  for (const { range, why } of v4Blocked) {
    if (addr.match(range as [ipaddr.IPv4, number])) {
      return { ok: false, reason: `${addr.toString()} is ${why}` };
    }
  }
  // Second line of defense: anything ipaddr.js does not call plain unicast is refused too.
  if (addr.range() !== 'unicast') {
    return { ok: false, reason: `${addr.toString()} is ${addr.range()}, not public unicast` };
  }
  return { ok: true };
}

/** The IPv4 address embedded in the last 32 bits, for the forms that carry one. */
function embeddedV4(addr: ipaddr.IPv6): ipaddr.IPv4 | undefined {
  const b = addr.toByteArray();
  const head = b.slice(0, 12);
  const isMapped = addr.isIPv4MappedAddress(); // ::ffff:0:0/96
  // NAT64 well-known prefix 64:ff9b::/96
  const isNat64 =
    head[0] === 0 &&
    head[1] === 0x64 &&
    head[2] === 0xff &&
    head[3] === 0x9b &&
    head.slice(4).every((x) => x === 0);
  // IPv4-compatible ::/96 (deprecated, but some stacks still accept it)
  const isCompat = head.every((x) => x === 0);
  if (!isMapped && !isNat64 && !isCompat) return undefined;
  return new ipaddr.IPv4(b.slice(12, 16));
}

function checkV6(addr: ipaddr.IPv6): IpVerdict {
  const embedded = embeddedV4(addr);
  if (embedded) {
    // Apply the IPv4 rules to the embedded address, so ::ffff:127.0.0.1 is loopback.
    const inner = checkV4(embedded);
    return inner.ok ? inner : { ok: false, reason: `${addr.toString()} embeds ${inner.reason}` };
  }
  for (const { range, why } of v6Blocked) {
    if (addr.match(range as [ipaddr.IPv6, number])) {
      return { ok: false, reason: `${addr.toString()} is ${why}` };
    }
  }
  if (addr.range() !== 'unicast') {
    return { ok: false, reason: `${addr.toString()} is ${addr.range()}, not public unicast` };
  }
  if (!addr.match(V6_GLOBAL_UNICAST as [ipaddr.IPv6, number])) {
    return { ok: false, reason: `${addr.toString()} is outside global unicast 2000::/3` };
  }
  return { ok: true };
}

/**
 * Decides whether an IP address may be connected to.
 * The input must be a canonical IP literal (what DNS returns). Anything else is refused,
 * because loose spellings such as "127.1" must never reach this function from user input.
 */
export function isPublicAddress(ip: string): IpVerdict {
  const family = isIP(ip);
  if (family === 0) return { ok: false, reason: `${JSON.stringify(ip)} is not an IP address` };
  const addr = ipaddr.parse(ip);
  return family === 4 ? checkV4(addr as ipaddr.IPv4) : checkV6(addr as ipaddr.IPv6);
}
