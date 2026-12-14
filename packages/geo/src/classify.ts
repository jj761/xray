import { cdnByRange, type CdnLists } from './cdn.js';
import type { IpDatabases } from './dbip.js';
import { parseIp } from './ip.js';

// CDN and anycast classification (PLAN.md section 12.3, honesty rule H2). An address is a CDN
// edge when a provider's published ranges contain it or its network (ASN) is on the CDN list.
// Only an address that is not a CDN edge gets a location: for an edge, the location databases
// name the edge, which says nothing about where the site's server is.

/** cdn: a CDN edge or anycast front end. origin-host: a network that is not on the CDN lists.
 * unknown: the network could not be looked up. */
export type Edge = 'cdn' | 'origin-host' | 'unknown';

export interface IpLocation {
  city: string | null;
  country: string | null;
  /** Rounded to one decimal: city level is all these databases can give. */
  latitude: number | null;
  longitude: number | null;
}

export interface IpInfo {
  ip: string;
  edge: Edge;
  /** CDN provider name when edge is cdn. */
  cdn: string | null;
  asn: number | null;
  organization: string | null;
  /** Approximate location, only when edge is origin-host. */
  location: IpLocation | null;
}

export interface Geo {
  lookup(ip: string): IpInfo;
  /** False when the DB-IP databases are not installed: then only the range lists are used. */
  readonly hasDatabases: boolean;
}

const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

export function createGeo(lists: CdnLists, databases: IpDatabases | null): Geo {
  return {
    hasDatabases: databases !== null,
    lookup(ip) {
      const info: IpInfo = {
        ip,
        edge: 'unknown',
        cdn: null,
        asn: null,
        organization: null,
        location: null,
      };
      const parsed = parseIp(ip);
      if (!parsed) return info;
      const network = databases?.asn(ip) ?? null;
      if (network) {
        info.asn = network.asn;
        info.organization = network.organization;
      }
      const cdn =
        cdnByRange(parsed, lists) ?? (network ? (lists.asns.get(network.asn) ?? null) : null);
      if (cdn) return { ...info, edge: 'cdn', cdn };
      if (!network) return info;
      const city = databases?.city(ip) ?? null;
      return {
        ...info,
        edge: 'origin-host',
        location: city
          ? {
              city: city.city,
              country: city.country,
              latitude: round1(city.latitude),
              longitude: round1(city.longitude),
            }
          : null,
      };
    },
  };
}

/** "Mumbai, IN", "IN", or null. */
export function locationLabel(location: IpLocation | null): string | null {
  if (!location) return null;
  const parts = [location.city, location.country].filter(
    (p): p is string => p !== null && p !== '',
  );
  return parts.length > 0 ? parts.join(', ') : null;
}
