import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import mmdb, { type AsnResponse, type CityResponse } from 'mmdb-lib';
import { GEO_DATA_DIR } from './cdn.js';

// DB-IP Lite databases (CC BY 4.0, https://db-ip.com): IP to ASN and IP to City. They are
// downloaded by pnpm geo:download into data/dbip/ and are not in git.

export const DBIP_ATTRIBUTION = 'IP geolocation by DB-IP (https://db-ip.com), CC BY 4.0.';
export const DBIP_DIR = join(GEO_DATA_DIR, 'dbip');

export interface AsnRecord {
  asn: number;
  organization: string | null;
}

export interface CityRecord {
  city: string | null;
  /** ISO 3166 two-letter code. */
  country: string | null;
  latitude: number | null;
  longitude: number | null;
}

/** Lookups the classifier needs. Tests pass a stand-in. */
export interface IpDatabases {
  asn(ip: string): AsnRecord | null;
  city(ip: string): CityRecord | null;
}

/** A DB-IP ASN record in the report's terms; null when the address has no network. */
export function asnRecord(raw: Partial<AsnResponse> | null): AsnRecord | null {
  if (!raw?.autonomous_system_number) return null;
  return {
    asn: raw.autonomous_system_number,
    organization: raw.autonomous_system_organization ?? null,
  };
}

export function cityRecord(raw: CityResponse | null): CityRecord | null {
  if (!raw) return null;
  return {
    city: raw.city?.names?.en ?? null,
    country: raw.country?.iso_code ?? null,
    latitude: raw.location?.latitude ?? null,
    longitude: raw.location?.longitude ?? null,
  };
}

/** Opens both databases from the directory, or returns null when either file is missing. */
export function openDbip(dir = DBIP_DIR): IpDatabases | null {
  const asnPath = join(dir, 'dbip-asn-lite.mmdb');
  const cityPath = join(dir, 'dbip-city-lite.mmdb');
  if (!existsSync(asnPath) || !existsSync(cityPath)) return null;
  const asn = new mmdb.Reader<AsnResponse>(readFileSync(asnPath));
  const city = new mmdb.Reader<CityResponse>(readFileSync(cityPath));
  return {
    asn: (ip) => asnRecord(asn.get(ip)),
    city: (ip) => cityRecord(city.get(ip)),
  };
}
