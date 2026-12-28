import {
  DURATIONS_KEY,
  REPORT_SCHEMA_VERSION,
  SCREENSHOT_NAMES,
  decodeEvent,
  scanStreamKey,
  screenshotKey,
  type FailReason,
  type OverviewSection,
  type ReportSections,
} from '@openhood/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import { keyHash } from './cache-key.js';
import type { Db } from './db.js';
import { screenshotObjectKey, type ObjectStore } from './storage.js';
import { appendEvent, readEntries } from './stream.js';

// The finalizer turns a finished scan into a stored report (PLAN.md section 8.3). It reads the
// scan's event stream from the start on its own connection, so it does not depend on any
// browser being connected. When the scan ends it validates what arrived, writes the report to
// Postgres and releases the "scan in progress" marker.
//
// If the API restarts mid scan, recover() re-attaches to scans that were still running; the
// stream is replayed from its first entry, so nothing is lost.

// The longest a scan can run: 60 s scan deadline, 90 s wait for a Lighthouse slot and 3 runs
// of up to 55 s each (P1), with room to spare.
const SCAN_DEADLINE_MS = 6 * 60_000;

/**
 * The report's grade per section, read from the sections that carry one (Speed from M5).
 * Overview and Tech have no grade; a section without a grade is left out (H3).
 */
export function gradesOf(sections: ReportSections): Record<string, string> {
  const grades: Record<string, string> = {};
  const speed = sections.speed?.data as { grade?: { grade?: unknown } } | undefined;
  if (typeof speed?.grade?.grade === 'string') grades.speed = speed.grade.grade;
  const security = sections.security?.data as
    { grades?: { security?: { grade?: unknown }; privacy?: { grade?: unknown } } } | undefined;
  if (typeof security?.grades?.security?.grade === 'string') {
    grades.security = security.grades.security.grade;
  }
  if (typeof security?.grades?.privacy?.grade === 'string') {
    grades.privacy = security.grades.privacy.grade;
  }
  return grades;
}
const READ_BLOCK_MS = 5_000;

export interface FinalizerDeps {
  redis: Redis;
  db: Db;
  log: FastifyBaseLogger;
  /** Where screenshots are kept. Without one they stay in Redis until they expire. */
  store?: ObjectStore;
}

export class Finalizer {
  private readonly tracking = new Map<string, Promise<void>>();
  private stopped = false;
  private readonly connections = new Set<Redis>();

  constructor(private readonly deps: FinalizerDeps) {}

  /** Starts following a scan. Safe to call twice for the same scan. */
  track(scanId: string): void {
    if (this.stopped || this.tracking.has(scanId)) return;
    const run = this.follow(scanId)
      .catch((error: unknown) => {
        // Shutting down closes the reading connection. The scan is still running: leave it
        // for recover() on the next start instead of marking it failed.
        if (this.stopped) return;
        this.deps.log.error({ err: error, scanId }, 'finalizer failed');
        return this.finish(scanId, { failed: 'internal_error' }).catch(() => undefined);
      })
      .finally(() => this.tracking.delete(scanId));
    this.tracking.set(scanId, run);
  }

  /** Resolves when every tracked scan has been stored. Used by tests and shutdown. */
  async idle(): Promise<void> {
    while (this.tracking.size > 0) await Promise.allSettled([...this.tracking.values()]);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const c of this.connections) c.disconnect();
    await this.idle();
  }

  /** Re-attaches to scans that were queued or running when the API last stopped. */
  async recover(): Promise<number> {
    const { db, redis } = this.deps;
    const open = await db
      .selectFrom('scans')
      .select(['id', 'created_at'])
      .where('status', 'in', ['queued', 'running'])
      .execute();
    let resumed = 0;
    for (const scan of open) {
      const tooOld = Date.now() - scan.created_at.getTime() > SCAN_DEADLINE_MS * 2;
      const streamExists = (await redis.exists(scanStreamKey(scan.id))) === 1;
      if (tooOld || !streamExists) {
        await this.finish(scan.id, { failed: tooOld ? 'timeout' : 'internal_error' });
      } else {
        this.track(scan.id);
        resumed++;
      }
    }
    return resumed;
  }

  private async follow(scanId: string): Promise<void> {
    const conn = this.deps.redis.duplicate();
    this.connections.add(conn);
    try {
      let last = '0';
      const sections: ReportSections = {};
      let markedRunning = false;
      const deadline = Date.now() + SCAN_DEADLINE_MS;

      while (!this.stopped && Date.now() < deadline) {
        const entries = await readEntries(conn, scanId, last, READ_BLOCK_MS);
        if (!entries) continue;
        for (const entry of entries) {
          last = entry.id;
          const decoded = decodeEvent(entry.raw);
          if (!decoded) {
            this.deps.log.warn({ scanId, entry: entry.id }, 'dropped an unreadable scan event');
            continue;
          }
          if (decoded.problem) {
            this.deps.log.warn(
              { scanId, problem: decoded.problem },
              'replaced an invalid scan event',
            );
          }
          const event = decoded.event;

          if (event.type === 'status' && event.stage !== 'queued' && !markedRunning) {
            markedRunning = true;
            await this.deps.db
              .updateTable('scans')
              .set({ status: 'running' })
              .where('id', '=', scanId)
              .where('status', '=', 'queued')
              .execute();
          } else if (event.type === 'section') {
            sections[event.section] = {
              status: event.status,
              ...(event.reason !== undefined ? { reason: event.reason } : {}),
              ...(event.data !== undefined ? { data: event.data } : {}),
            };
          } else if (event.type === 'done') {
            await this.storeScreenshots(scanId, sections);
            await this.finish(scanId, { sections, durationMs: event.durationMs });
            return;
          } else if (event.type === 'error') {
            await this.finish(scanId, { failed: event.reason });
            return;
          }
        }
      }
      if (!this.stopped) {
        // The worker never finished. End the stream for any watching browser, then store the failure.
        await appendEvent(this.deps.redis, scanId, { type: 'error', reason: 'timeout' }).catch(
          () => undefined,
        );
        await this.finish(scanId, { failed: 'timeout' });
      }
    } finally {
      this.connections.delete(conn);
      conn.disconnect();
    }
  }

  /**
   * Moves the scan's screenshots from Redis to object storage. A screenshot that cannot be
   * moved is removed from the report (with the reason) so the report never links to an image
   * that will disappear when its Redis copy expires.
   */
  private async storeScreenshots(scanId: string, sections: ReportSections): Promise<void> {
    const { store, redis, log } = this.deps;
    const overview = sections.overview?.data as OverviewSection | undefined;
    if (!store || !overview?.screenshots) return;
    const shots = overview.screenshots;
    for (const name of SCREENSHOT_NAMES) {
      if (shots[name] === null) continue;
      try {
        const image = await redis.getBuffer(screenshotKey(scanId, name));
        if (!image) throw new Error('the screenshot is no longer in Redis');
        await store.put(screenshotObjectKey(scanId, name), image, 'image/webp');
      } catch (error) {
        log.warn({ err: error, scanId, name }, 'could not store a screenshot');
        shots[name] = null;
        shots.missingReason ??= 'screenshot_not_stored';
      }
    }
  }

  /** Stores the outcome once. A second call for the same scan changes nothing. */
  private async finish(
    scanId: string,
    outcome: { sections: ReportSections; durationMs: number } | { failed: FailReason },
  ): Promise<void> {
    const { db, redis } = this.deps;
    const finishedAt = new Date();

    const cacheKey = await db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('scans')
        .select(['cache_key', 'status'])
        .where('id', '=', scanId)
        .forUpdate()
        .executeTakeFirst();
      if (!row || (row.status !== 'queued' && row.status !== 'running')) return undefined;

      if ('failed' in outcome) {
        await trx
          .updateTable('scans')
          .set({ status: 'failed', fail_reason: outcome.failed, finished_at: finishedAt })
          .where('id', '=', scanId)
          .execute();
      } else {
        const overview = outcome.sections.overview?.data as { finalUrl?: string } | undefined;
        await trx
          .updateTable('scans')
          .set({ status: 'done', final_url: overview?.finalUrl ?? null, finished_at: finishedAt })
          .where('id', '=', scanId)
          .execute();
        await trx
          .insertInto('reports')
          .values({
            scan_id: scanId,
            schema_version: REPORT_SCHEMA_VERSION,
            sections: JSON.stringify(outcome.sections),
            grades: JSON.stringify(gradesOf(outcome.sections)),
            ruleset_version: '',
          })
          .execute();
      }
      return row.cache_key;
    });
    if (cacheKey === undefined) return;

    // Release the in-progress marker only if it still points at this scan.
    const inflightKey = `inflight:${keyHash(cacheKey)}`;
    if ((await redis.get(inflightKey)) === scanId) await redis.del(inflightKey);

    if (!('failed' in outcome)) {
      await redis
        .multi()
        .lpush(DURATIONS_KEY, String(outcome.durationMs))
        .ltrim(DURATIONS_KEY, 0, 49)
        .exec();
    }
  }
}
