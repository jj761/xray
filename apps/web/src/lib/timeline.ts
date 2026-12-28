// Data for the load timeline at the top of the report: every recorded request as a tick, in three
// lanes, and the first request to each advertising or analytics company as a named label.

import type { SecuritySection, SpeedSection } from '@openhood/shared';
import { hostOf } from './format.js';

export interface TrackerMark {
  name: string;
  category: 'advertising' | 'analytics';
  /** Start of the first request to one of the company's hosts, in ms. */
  atMs: number;
  requests: number;
}

export interface TimelineData {
  /** Width of the axis in ms, rounded up to a whole second. */
  spanMs: number;
  firstParty: number[];
  otherThird: number[];
  trackers: TrackerMark[];
  /** Trackers with no request among the recorded rows (they came after the first 150). */
  unplaced: string[];
  loadMs: number | null;
  /** When the last tracker was first contacted, if any. */
  lastTrackerMs: number | null;
}

export function timelineOf(
  speed: SpeedSection,
  security: SecuritySection | undefined,
  loadMs: number | null,
): TimelineData {
  const rows = speed.waterfall.rows;
  const trackerHosts = new Map<string, { name: string; category: TrackerMark['category'] }>();
  const trackerCompanies = (security?.thirdParties.companies ?? []).filter(
    (c): c is typeof c & { category: TrackerMark['category'] } =>
      c.category === 'advertising' || c.category === 'analytics',
  );
  for (const c of trackerCompanies) {
    for (const h of c.hosts) trackerHosts.set(h, { name: c.name, category: c.category });
  }

  const first = new Map<string, number>();
  const firstParty: number[] = [];
  const otherThird: number[] = [];
  let end = 0;
  for (const r of rows) {
    const phases = [r.dnsMs, r.connectMs, r.tlsMs, r.waitMs, r.downloadMs].filter((p) => p > 0);
    end = Math.max(end, r.startMs + phases.reduce((a, b) => a + b, 0));
    const tracker = trackerHosts.get(hostOf(r.url));
    if (tracker) {
      if (!first.has(tracker.name)) first.set(tracker.name, r.startMs);
    } else if (r.thirdParty) {
      otherThird.push(r.startMs);
    } else {
      firstParty.push(r.startMs);
    }
  }

  const trackers: TrackerMark[] = [];
  const unplaced: string[] = [];
  for (const c of trackerCompanies) {
    const at = first.get(c.name);
    if (at === undefined) unplaced.push(c.name);
    else trackers.push({ name: c.name, category: c.category, atMs: at, requests: c.requests });
  }
  trackers.sort((a, b) => a.atMs - b.atMs);

  const spanMs = Math.max(1000, Math.ceil(Math.max(end, loadMs ?? 0) / 1000) * 1000);
  return {
    spanMs,
    firstParty,
    otherThird,
    trackers,
    unplaced,
    loadMs,
    lastTrackerMs: trackers.length > 0 ? trackers[trackers.length - 1]!.atMs : null,
  };
}
