import { SCREENSHOT_NAMES } from '@openhood/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from './db.js';
import { screenshotObjectKey, type ObjectStore } from './storage.js';

// Reports and their screenshots are deleted 90 days after the scan, as the privacy page says
// (apps/web/src/pages/PrivacyPage.tsx). The API runs this at start and then every few hours.

export const RETENTION_DAYS = 90;
/** Scans removed per pass, so one pass never holds the database for long. */
const BATCH = 200;

export interface RetentionDeps {
  db: Db;
  store?: ObjectStore;
  log?: FastifyBaseLogger;
  now?: () => Date;
}

/**
 * Deletes finished scans older than the retention period: screenshots first, then the scan row,
 * whose report goes with it (on delete cascade). Scans still queued or running are left alone.
 * Returns the number of scans deleted.
 */
export async function purgeExpiredScans(deps: RetentionDeps): Promise<number> {
  const now = deps.now?.() ?? new Date();
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
  let total = 0;
  for (;;) {
    const expired = await deps.db
      .selectFrom('scans')
      .select('id')
      .where('created_at', '<', cutoff)
      .where('status', 'in', ['done', 'failed'])
      .orderBy('created_at')
      .limit(BATCH)
      .execute();
    if (expired.length === 0) break;
    const ids = expired.map((s) => s.id);
    if (deps.store) {
      for (const id of ids) {
        for (const name of SCREENSHOT_NAMES) await deps.store.delete(screenshotObjectKey(id, name));
      }
    }
    await deps.db.deleteFrom('scans').where('id', 'in', ids).execute();
    total += ids.length;
    if (expired.length < BATCH) break;
  }
  if (total > 0)
    deps.log?.info({ deleted: total, cutoff: cutoff.toISOString() }, 'old scans deleted');
  return total;
}

/** Runs purgeExpiredScans now and then every intervalMs; returns a function that stops it. */
export function scheduleRetention(deps: RetentionDeps, intervalMs = 6 * 60 * 60 * 1000) {
  const run = () =>
    void purgeExpiredScans(deps).catch((error: unknown) =>
      deps.log?.error({ err: error }, 'retention pass failed'),
    );
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
