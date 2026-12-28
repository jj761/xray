import { createHash, randomBytes } from 'node:crypto';
import {
  DENYLIST_KEY,
  DURATIONS_KEY,
  LIGHTHOUSE_DURATIONS_KEY,
  LIGHTHOUSE_MAX_QUEUE_WAIT_MS,
  SCAN_QUEUE,
  newScanId,
  type LighthouseJob,
  type ScanJob,
} from '@openhood/shared';
import { parseScanUrl, type ParseOptions } from '@openhood/netguard';
import type { Queue } from 'bullmq';
import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import { getDomain } from 'tldts';
import { cacheKeyFor, keyHash } from './cache-key.js';
import type { Config } from './config.js';
import type { Db } from './db.js';
import type { Finalizer } from './finalizer.js';
import { RateLimiter } from './rate-limit.js';
import { appendEvent } from './stream.js';

const DAY_MS = 86_400_000;
const CACHE_MAX_AGE_MS = DAY_MS;
const COOLDOWN_SECONDS = 60;
const FORCE_COOLDOWN_SECONDS = 3600;
const INFLIGHT_SECONDS = 600;
/** Assumed length of one Lighthouse job until real durations have been recorded. */
const DEFAULT_LIGHTHOUSE_JOB_MS = 20_000;

export type SubmitResult =
  | { kind: 'rejected'; reason: string }
  | { kind: 'cached'; scanId: string }
  | { kind: 'accepted'; scanId: string }
  | { kind: 'limited'; reason: 'rate_limited' | 'domain_cooldown'; retryAfterSec: number }
  | { kind: 'unavailable'; reason: 'busy' | 'daily_capacity'; retryAfterSec: number };

export interface ScanServiceDeps {
  config: Pick<
    Config,
    'MAX_WAITING' | 'DAILY_GLOBAL_LIMIT' | 'IP_LIMIT_10MIN' | 'IP_LIMIT_DAY' | 'WORKER_SLOTS'
  >;
  redis: Redis;
  db: Db;
  queue: Queue<ScanJob>;
  /** The Lighthouse queue, for admission control on its single worker (P1). */
  lighthouseQueue?: Queue<LighthouseJob>;
  finalizer: Finalizer;
  log: FastifyBaseLogger;
  /**
   * Load test only (PLAN.md section 13): a forced request always starts a new scan (no cache, no
   * sharing a running scan, no hourly limit) and the per-domain cooldown is off, so a farm of 7
   * synthetic sites can carry 20 real scans at once.
   * Set from OPENHOOD_BENCH_POLICY, which production refuses to start with.
   */
  bench?: boolean;
  /** Extra intake options. Only tests pass extraAllowedPorts. */
  parseOptions?: Pick<ParseOptions, 'extraAllowedPorts'>;
  now?: () => number;
}

/** Runs one job at a time. See ScanService.submit for why. */
class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export class ScanService {
  private readonly mutex = new Mutex();
  private readonly limiter: RateLimiter;
  private readonly now: () => number;

  constructor(private readonly deps: ScanServiceDeps) {
    this.limiter = new RateLimiter(deps.redis);
    this.now = deps.now ?? Date.now;
  }

  /**
   * Decides what to do with a scan request. Requests are handled one at a time: the check
   * "is the queue full" and the enqueue that follows must not interleave with another request,
   * or a burst could push the queue past MAX_WAITING (rule S3). One API process is enough for
   * v1, so a process local lock is sufficient.
   */
  submit(input: { url: string; force: boolean; clientIp: string }): Promise<SubmitResult> {
    return this.mutex.run(() => this.decide(input));
  }

  private async decide(input: {
    url: string;
    force: boolean;
    clientIp: string;
  }): Promise<SubmitResult> {
    const { redis, db, queue, config } = this.deps;
    const now = this.now();

    // 1. URL intake (section 6.1), including the operator denylist.
    const denylist = new Set(await redis.smembers(DENYLIST_KEY));
    const parsed = parseScanUrl(input.url, { denylist, ...this.deps.parseOptions });
    if (!parsed.ok) return { kind: 'rejected', reason: parsed.error };
    const target = parsed.value;
    const cacheKey = cacheKeyFor(target.url);
    const kh = keyHash(cacheKey);

    // 2. A finished report younger than 24 hours is returned as is. "Scan again" (force) may
    // bypass it once per page per hour.
    const latest = await db
      .selectFrom('scans')
      .select(['id', 'finished_at'])
      .where('cache_key', '=', cacheKey)
      .where('status', '=', 'done')
      .orderBy('finished_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    const fresh =
      latest?.finished_at != null && now - latest.finished_at.getTime() < CACHE_MAX_AGE_MS;
    const forceAllowed =
      input.force &&
      (this.deps.bench === true ||
        (await redis.set(`force:${kh}`, '1', 'EX', FORCE_COOLDOWN_SECONDS, 'NX')) === 'OK');
    if (latest && fresh && !forceAllowed) return { kind: 'cached', scanId: latest.id };

    // 3. The same page is already being scanned: share that scan.
    const inflight = await redis.get(`inflight:${kh}`);
    const benchForce = this.deps.bench === true && input.force;
    if (inflight && !benchForce) return { kind: 'accepted', scanId: inflight };

    // 4. At most one fresh scan per registrable domain per minute, across all visitors.
    const domain = getDomain(target.hostname) ?? target.hostname;
    const cooldownLeft = this.deps.bench === true ? 0 : await redis.ttl(`cooldown:${domain}`);
    if (cooldownLeft > 0) {
      if (latest) return { kind: 'cached', scanId: latest.id };
      return { kind: 'limited', reason: 'domain_cooldown', retryAfterSec: cooldownLeft };
    }

    // 5. Backpressure (rule S3): never accept work the queue cannot hold.
    const waiting = await queue.getWaitingCount();
    if (waiting >= config.MAX_WAITING) {
      return {
        kind: 'unavailable',
        reason: 'busy',
        retryAfterSec: await this.estimateRetryAfter(waiting),
      };
    }

    // 5b. The same for Lighthouse: one run at a time, so a scan accepted now would wait for
    // every Lighthouse job already queued plus the one each waiting scan will add. Beyond the
    // longest wait a scan accepts, refuse now instead of reporting Speed as "busy" later.
    const lighthouseWaitMs = await this.estimateLighthouseWaitMs(waiting);
    if (lighthouseWaitMs > LIGHTHOUSE_MAX_QUEUE_WAIT_MS) {
      return {
        kind: 'unavailable',
        reason: 'busy',
        retryAfterSec: Math.min(
          300,
          Math.max(5, Math.ceil((lighthouseWaitMs - LIGHTHOUSE_MAX_QUEUE_WAIT_MS) / 1000)),
        ),
      };
    }

    // 6. Rate limits: per visitor (10 minutes and a day) and for the whole site (a day).
    const ipHash = await this.hashClientIp(input.clientIp, now);
    const verdict = await this.limiter.consume(
      [
        { key: `rl:ip10:${ipHash}`, windowMs: 10 * 60_000, limit: config.IP_LIMIT_10MIN },
        { key: `rl:ipday:${ipHash}`, windowMs: DAY_MS, limit: config.IP_LIMIT_DAY },
        { key: 'rl:global', windowMs: DAY_MS, limit: config.DAILY_GLOBAL_LIMIT },
      ],
      now,
    );
    if (!verdict.allowed) {
      const retryAfterSec = Math.ceil(verdict.retryAfterMs / 1000);
      return verdict.limitIndex === 2
        ? { kind: 'unavailable', reason: 'daily_capacity', retryAfterSec }
        : { kind: 'limited', reason: 'rate_limited', retryAfterSec };
    }

    // 7. Accept: store the scan, announce it on its stream, hand it to the queue.
    const scanId = newScanId();
    await db
      .insertInto('scans')
      .values({
        id: scanId,
        cache_key: cacheKey,
        input_url: target.url,
        status: 'queued',
        client_ip_hash: ipHash,
      })
      .execute();
    try {
      await redis.set(`inflight:${kh}`, scanId, 'EX', INFLIGHT_SECONDS);
      await redis.set(`cooldown:${domain}`, '1', 'EX', COOLDOWN_SECONDS);
      await appendEvent(redis, scanId, { type: 'status', stage: 'queued', position: waiting + 1 });
      await queue.add(
        'scan',
        { scanId, url: target.url, cacheKey },
        {
          jobId: scanId,
          attempts: 1,
          removeOnComplete: { age: 3600, count: 1000 },
          removeOnFail: { age: 3600, count: 1000 },
        },
      );
    } catch (error) {
      await db
        .updateTable('scans')
        .set({ status: 'failed', fail_reason: 'internal_error', finished_at: new Date() })
        .where('id', '=', scanId)
        .execute();
      await redis.del(`inflight:${kh}`);
      throw error;
    }
    this.deps.finalizer.track(scanId);
    return { kind: 'accepted', scanId };
  }

  /**
   * Expected wait before a new scan's Lighthouse job starts: the Lighthouse jobs waiting or
   * running, plus one for each scan waiting ahead, times the recent median job length.
   */
  async estimateLighthouseWaitMs(scansWaiting: number): Promise<number> {
    const queue = this.deps.lighthouseQueue;
    if (!queue) return 0;
    const counts = await queue.getJobCounts('waiting', 'active', 'prioritized', 'delayed');
    const ahead =
      (counts.waiting ?? 0) +
      (counts.active ?? 0) +
      (counts.prioritized ?? 0) +
      (counts.delayed ?? 0) +
      scansWaiting;
    if (ahead === 0) return 0;
    const recent = (await this.deps.redis.lrange(LIGHTHOUSE_DURATIONS_KEY, 0, 49))
      .map(Number)
      .filter(Number.isFinite);
    const sorted = [...recent].sort((a, b) => a - b);
    const medianMs =
      sorted.length > 0
        ? (sorted[Math.floor(sorted.length / 2)] as number)
        : DEFAULT_LIGHTHOUSE_JOB_MS;
    return ahead * medianMs;
  }

  /** Seconds a rejected visitor should wait: recent median scan time times the work ahead. */
  async estimateRetryAfter(waiting: number): Promise<number> {
    const recent = (await this.deps.redis.lrange(DURATIONS_KEY, 0, 49))
      .map(Number)
      .filter(Number.isFinite);
    const sorted = [...recent].sort((a, b) => a - b);
    const medianMs = sorted.length > 0 ? (sorted[Math.floor(sorted.length / 2)] as number) : 20_000;
    const seconds = Math.ceil(((waiting + 1) * medianMs) / 1000 / this.deps.config.WORKER_SLOTS);
    return Math.min(300, Math.max(5, seconds));
  }

  /**
   * Visitors are identified by a salted hash that changes every day. The raw address is never
   * stored, and yesterday's hashes cannot be linked to today's.
   */
  private async hashClientIp(ip: string, now: number): Promise<string> {
    const day = new Date(now).toISOString().slice(0, 10);
    const saltKey = `ipsalt:${day}`;
    await this.deps.redis.set(saltKey, randomBytes(16).toString('hex'), 'EX', 2 * 86_400, 'NX');
    const salt = (await this.deps.redis.get(saltKey)) ?? '';
    return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
  }
}

export { SCAN_QUEUE };
