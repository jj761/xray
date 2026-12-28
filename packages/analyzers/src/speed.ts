import { stripQuery } from '@openhood/detect';
import type {
  CapturedRequest,
  CoverageEntry,
  RawCapture,
  SpeedSection,
  WeightType,
} from '@openhood/shared';
import thirdPartyWeb from 'third-party-web/nostats-subset.js';
import { siteOf } from './page.js';

// third-party-web is a CommonJS module: Node gives it to ESM code as a default export only.
const { getEntity } = thirdPartyWeb;

// The parts of the Speed section that come from the recording pass (PLAN.md section 9.3):
// waterfall, page weight, heaviest resources, unused JS and CSS, and third-party cost.

export const WATERFALL_ROWS = 150;
export const HEAVIEST_COUNT = 10;
export const UNUSED_FILES = 10;
export const THIRD_PARTY_ROWS = 100;
const URL_CHARS = 300;

/** Chrome resource types folded into the page weight buckets. */
export function weightType(resourceType: string): WeightType {
  switch (resourceType) {
    case 'Document':
      return 'document';
    case 'Script':
      return 'script';
    case 'Stylesheet':
      return 'style';
    case 'Image':
      return 'image';
    case 'Font':
      return 'font';
    case 'Media':
      return 'media';
    default:
      return 'other';
  }
}

const shortUrl = (url: string): string => stripQuery(url).slice(0, URL_CHARS);

/**
 * Tells first party from third party (PLAN.md section 9.4): first party is the page's
 * registrable domain, or any domain of the same third-party-web entity as the page (one company,
 * several domains). Everything else, and anything that is not http(s), is third party only when
 * it has a host.
 */
export function partyOf(pageUrl: string): (url: string) => 'first' | 'third' | null {
  const pageSite = siteOf(pageUrl);
  const pageEntity = getEntity(pageUrl)?.name ?? null;
  return (url) => {
    if (!/^https?:/i.test(url)) return null;
    const site = siteOf(url);
    if (site === null) return null;
    if (site === pageSite) return 'first';
    if (pageEntity !== null && getEntity(url)?.name === pageEntity) return 'first';
    return 'third';
  };
}

export type CaptureSpeedParts = Pick<
  SpeedSection,
  'waterfall' | 'weight' | 'heaviest' | 'unused' | 'thirdParties'
>;

function unused(entries: CoverageEntry[]): SpeedSection['unused']['js'] {
  let totalBytes = 0;
  let usedBytes = 0;
  const files = entries
    .filter((e) => e.totalBytes > 0)
    .map((e) => {
      const used = Math.min(e.usedBytes, e.totalBytes);
      totalBytes += e.totalBytes;
      usedBytes += used;
      const unusedBytes = e.totalBytes - used;
      return {
        url: shortUrl(e.url),
        totalBytes: e.totalBytes,
        unusedBytes,
        unusedPercent: Math.round((unusedBytes / e.totalBytes) * 1000) / 10,
      };
    })
    .sort((a, b) => b.unusedBytes - a.unusedBytes || a.url.localeCompare(b.url))
    .slice(0, UNUSED_FILES);
  return { totalBytes, unusedBytes: totalBytes - usedBytes, files };
}

export function speedFromCapture(capture: RawCapture): CaptureSpeedParts {
  const party = partyOf(capture.finalUrl);
  const requests = capture.requests.filter((r) => /^https?:/i.test(r.url));

  const byStart = [...requests].sort(
    (a, b) => (a.timing?.startMs ?? Infinity) - (b.timing?.startMs ?? Infinity),
  );
  const rows = byStart.slice(0, WATERFALL_ROWS).map((r: CapturedRequest) => ({
    url: shortUrl(r.url),
    type: weightType(r.resourceType),
    status: r.status,
    thirdParty: party(r.url) === 'third',
    startMs: Math.max(0, r.timing?.startMs ?? 0),
    dnsMs: r.timing?.dnsMs ?? -1,
    connectMs: r.timing?.connectMs ?? -1,
    tlsMs: r.timing?.tlsMs ?? -1,
    waitMs: r.timing?.waitMs ?? -1,
    downloadMs: r.timing?.downloadMs ?? -1,
    transferBytes: r.transferBytes,
    failed: r.failure !== null,
  }));
  const later = byStart.slice(WATERFALL_ROWS);

  const byType = {
    document: 0,
    script: 0,
    style: 0,
    image: 0,
    font: 0,
    media: 0,
    other: 0,
  } satisfies Record<WeightType, number>;
  const byParty = { first: 0, third: 0 };
  const entities = new Map<string, { category: string | null; requests: number; bytes: number }>();
  let totalBytes = 0;
  for (const r of requests) {
    totalBytes += r.transferBytes;
    byType[weightType(r.resourceType)] += r.transferBytes;
    const p = party(r.url);
    if (p === null) continue;
    byParty[p] += r.transferBytes;
    if (p === 'third') {
      const entity = getEntity(r.url);
      const name = entity?.name ?? siteOf(r.url) ?? 'unknown';
      const row = entities.get(name) ?? {
        category: entity?.category ?? null,
        requests: 0,
        bytes: 0,
      };
      row.requests += 1;
      row.bytes += r.transferBytes;
      entities.set(name, row);
    }
  }

  const heaviest = [...requests]
    .filter((r) => r.transferBytes > 0)
    .sort((a, b) => b.transferBytes - a.transferBytes || a.url.localeCompare(b.url))
    .slice(0, HEAVIEST_COUNT)
    .map((r) => ({
      url: shortUrl(r.url),
      type: weightType(r.resourceType),
      transferBytes: r.transferBytes,
    }));

  const thirdParties = [...entities.entries()]
    .map(([name, v]) => ({
      name: name.slice(0, 80),
      category: v.category,
      requests: v.requests,
      transferBytes: v.bytes,
    }))
    .sort((a, b) => b.transferBytes - a.transferBytes || a.name.localeCompare(b.name))
    .slice(0, THIRD_PARTY_ROWS);

  return {
    waterfall: {
      rows,
      rest: {
        count: later.length,
        transferBytes: later.reduce((n, r) => n + r.transferBytes, 0),
      },
    },
    weight: { totalBytes, requests: requests.length, byType, byParty },
    heaviest,
    unused: { js: unused(capture.coverage.js), css: unused(capture.coverage.css) },
    thirdParties,
  };
}
