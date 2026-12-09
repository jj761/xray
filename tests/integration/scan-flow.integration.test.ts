import { createNetContext } from '@xray/netguard';
import { FakeResolver, startOrigin, type Origin } from '@xray/netguard/testing';
import {
  SCAN_QUEUE,
  ScanJobSchema,
  scanStreamKey,
  type ScanEvent,
  type ScanJob,
} from '@xray/shared';
import { Queue, Worker } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../apps/api/src/app.js';
import { loadConfig, type Config } from '../../apps/api/src/config.js';
import { createDb, createPool, type Db } from '../../apps/api/src/db.js';
import { Finalizer } from '../../apps/api/src/finalizer.js';
import { runMigrations } from '../../apps/api/src/migrate.js';
import { ScanService } from '../../apps/api/src/scan-service.js';
import { appendEvent } from '../../apps/api/src/stream.js';
import { runScan } from '../../apps/worker/src/scan.js';

// The API, the finalizer and a worker run in this process against a real Redis (database 1)
// and a real Postgres (xray_test). The scanned "website" is a local test origin.

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/1';
const DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://xray:xray_dev_only@127.0.0.1:5432/xray_test';

const log = pino({ level: 'silent' });
let origin: Origin;
let redis: Redis;
let pool: ReturnType<typeof createPool>;
let db: Db;
let queue: Queue<ScanJob>;
let app: FastifyInstance;
let finalizer: Finalizer;
let service: ScanService;
let worker: Worker | undefined;
let baseUrl: string;
let config: Config;
let nextHost = 0;

const host = () => `site${nextHost++}.example`;
const target = (h: string, path = '/') => `http://${h}:${origin.port}${path}`;

async function startWorker(): Promise<void> {
  worker = new Worker<ScanJob>(
    SCAN_QUEUE,
    async (bullJob) => {
      const job = ScanJobSchema.parse(bullJob.data);
      // Every test host (site0.example, site1.example, ...) points at the local origin.
      const ctxResolver = new FakeResolver(
        Object.fromEntries(
          Array.from({ length: nextHost + 1 }, (_, i) => [`site${i}.example`, ['127.0.0.1']]),
        ),
      );
      await runScan(job, {
        emit: (event) => appendEvent(redis, job.scanId, event).then(() => undefined),
        makeContext: (denylist) =>
          createNetContext({
            resolver: ctxResolver,
            denylist,
            testAllow: { address: '127.0.0.1', port: origin.port },
            env: { NODE_ENV: 'test' },
          }),
        denylist: async () => new Set(),
        deadlineMs: 10_000,
      });
    },
    { connection: redis.duplicate({ maxRetriesPerRequest: null }), concurrency: 2 },
  );
  await worker.waitUntilReady();
}

async function post(body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${baseUrl}/api/scans`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    headers: res.headers,
    body: (await res.json()) as Record<string, unknown>,
  };
}

interface Frame {
  id: string;
  type: string;
  event: ScanEvent;
}

/** Reads an event stream until it ends (the server closes it after a terminal event). */
async function readStream(scanId: string, lastEventId?: string): Promise<Frame[]> {
  const res = await fetch(`${baseUrl}/api/scans/${scanId}/events`, {
    headers: lastEventId ? { 'last-event-id': lastEventId } : {},
  });
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  const text = await res.text();
  const frames: Frame[] = [];
  for (const block of text.split('\n\n')) {
    const id = /^id: (.+)$/m.exec(block)?.[1];
    const type = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.+)$/m.exec(block)?.[1];
    if (id && type && data) frames.push({ id, type, event: JSON.parse(data) as ScanEvent });
  }
  return frames;
}

const defaultSite: Parameters<Origin['setHandler']>[0] = (req, res) => {
  if (req.url === '/robots.txt') {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html', server: 'itest' });
  res.end('<html>ok</html>');
};

async function settle(): Promise<void> {
  await finalizer.idle();
}

beforeAll(async () => {
  origin = await startOrigin(defaultSite);
  redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
  pool = createPool(DATABASE_URL);
  db = createDb(pool);
  await runMigrations(pool);
});

afterAll(async () => {
  await origin.close();
  await redis.quit();
  await pool.end();
});

beforeEach(async () => {
  origin.setHandler(defaultSite);
  await redis.flushdb();
  await pool.query('truncate scans, reports, denylist, optout_requests cascade');
  config = loadConfig({
    NODE_ENV: 'test',
    REDIS_URL,
    DATABASE_URL,
    MAX_WAITING: '3',
    IP_LIMIT_10MIN: '100',
    IP_LIMIT_DAY: '100',
  });
  queue = new Queue<ScanJob>(SCAN_QUEUE, {
    connection: redis.duplicate({ maxRetriesPerRequest: null }),
  });
  await queue.obliterate({ force: true });
  finalizer = new Finalizer({ redis, db, log });
  service = new ScanService({
    config,
    redis,
    db,
    queue,
    finalizer,
    log,
    parseOptions: { extraAllowedPorts: [origin.port] },
  });
  app = await buildApp({
    config,
    redis,
    db,
    service,
    finalizer,
    logger: log,
    queueWaiting: () => queue.getWaitingCount(),
  });
  baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
});

afterEach(async () => {
  await worker?.close(true);
  worker = undefined;
  await app.close();
  await queue.close();
});

describe('a scan from request to stored report', () => {
  it('streams the overview and then done, and stores the report', async () => {
    await startWorker();
    const h = host();
    const accepted = await post({ url: target(h, '/page') });
    expect(accepted.status).toBe(202);
    const scanId = accepted.body.scanId as string;

    const frames = await readStream(scanId);
    expect(frames.map((f) => f.type)).toEqual(['status', 'status', 'status', 'section', 'done']);
    expect(frames.at(-2)?.event).toMatchObject({
      type: 'section',
      section: 'overview',
      status: 'ok',
    });

    await settle();
    const report = await fetch(`${baseUrl}/api/reports/${scanId}`);
    expect(report.status).toBe(200);
    const body = (await report.json()) as {
      sections: { overview: { status: string } };
      scanId: string;
    };
    expect(body.scanId).toBe(scanId);
    expect(body.sections.overview.status).toBe('ok');
  });

  it('delivers the first overview event within 2 seconds of the request', async () => {
    await startWorker();
    const started = Date.now();
    const accepted = await post({ url: target(host()) });
    const res = await fetch(`${baseUrl}/api/scans/${accepted.body.scanId as string}/events`);
    const reader = res.body!.getReader();
    let seen = '';
    while (!seen.includes('event: section')) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += new TextDecoder().decode(value);
    }
    await reader.cancel();
    expect(seen).toContain('event: section');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('a second request for the same page returns the stored report at once', async () => {
    await startWorker();
    const url = target(host(), '/same');
    const first = await post({ url });
    await readStream(first.body.scanId as string);
    await settle();

    const started = Date.now();
    const second = await post({ url });
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ cached: true, scanId: first.body.scanId });
    expect(Date.now() - started).toBeLessThan(500);
    expect(origin.requests.filter((r) => r.url === '/same')).toHaveLength(1);
  });

  it('shares one scan between two requests that arrive while it is running', async () => {
    const url = target(host(), '/dedupe');
    const a = await post({ url });
    const b = await post({ url });
    expect(a.status).toBe(202);
    expect(b.status).toBe(202);
    expect(b.body.scanId).toBe(a.body.scanId);
    expect(await queue.getWaitingCount()).toBe(1);
  });

  it('treats a trailing slash and a different host case as the same page', async () => {
    const h = host();
    const a = await post({ url: target(h, '/p/') });
    const b = await post({ url: `http://${h.toUpperCase()}:${origin.port}/p` });
    expect(b.body.scanId).toBe(a.body.scanId);
  });
});

describe('resuming an event stream', () => {
  it('replays only the events after Last-Event-ID', async () => {
    await startWorker();
    const accepted = await post({ url: target(host()) });
    const scanId = accepted.body.scanId as string;
    const all = await readStream(scanId);
    expect(all.length).toBeGreaterThanOrEqual(4);

    const resumeAfter = all[1]!;
    const rest = await readStream(scanId, resumeAfter.id);
    expect(rest.map((f) => f.id)).toEqual(all.slice(2).map((f) => f.id));
    expect(rest.at(-1)?.type).toBe('done');
  });

  it('a stream opened after the scan finished replays everything and closes', async () => {
    await startWorker();
    const accepted = await post({ url: target(host()) });
    const scanId = accepted.body.scanId as string;
    const live = await readStream(scanId);
    const again = await readStream(scanId);
    expect(again.map((f) => f.type)).toEqual(live.map((f) => f.type));
  });

  it('ignores a malformed Last-Event-ID and starts from the beginning', async () => {
    await startWorker();
    const accepted = await post({ url: target(host()) });
    const scanId = accepted.body.scanId as string;
    const all = await readStream(scanId);
    const odd = await readStream(scanId, 'not-an-id; drop table scans');
    expect(odd.length).toBe(all.length);
  });

  it('rebuilds the events from the stored report once the live stream has expired', async () => {
    await startWorker();
    const accepted = await post({ url: target(host()) });
    const scanId = accepted.body.scanId as string;
    await readStream(scanId);
    await settle();
    await redis.del(scanStreamKey(scanId));

    const frames = await readStream(scanId);
    expect(frames.map((f) => f.type)).toEqual(['section', 'done']);
    expect(frames.map((f) => f.id)).toEqual(['1-0', '2-0']);

    const resumed = await readStream(scanId, '1-0');
    expect(resumed.map((f) => f.type)).toEqual(['done']);
  });

  it('answers 404 for a scan that never existed', async () => {
    const res = await fetch(`${baseUrl}/api/scans/abcdefghij/events`);
    expect(res.status).toBe(404);
  });
});

describe('refusals', () => {
  it('answers 503 busy with Retry-After once the queue is full, and accepts again after it drains', async () => {
    // No worker is running, so every accepted scan stays waiting.
    for (let i = 0; i < config.MAX_WAITING; i++) {
      expect((await post({ url: target(host()) })).status).toBe(202);
    }
    const refused = await post({ url: target(host()) });
    expect(refused.status).toBe(503);
    expect(refused.body.reason).toBe('busy');
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThanOrEqual(5);
    expect(await queue.getWaitingCount()).toBe(config.MAX_WAITING);

    await startWorker();
    await queue.drain();
    expect((await post({ url: target(host()) })).status).toBe(202);
  });

  it('never lets a burst push the queue past the limit', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, () => post({ url: target(host()) })),
    );
    expect(results.filter((r) => r.status === 202)).toHaveLength(config.MAX_WAITING);
    expect(results.filter((r) => r.status === 503)).toHaveLength(12 - config.MAX_WAITING);
    expect(await queue.getWaitingCount()).toBe(config.MAX_WAITING);
  });

  it('rate limits one visitor and tells them when to retry', async () => {
    await app.close();
    config = { ...config, IP_LIMIT_10MIN: 2 };
    service = new ScanService({
      config,
      redis,
      db,
      queue,
      finalizer,
      log,
      parseOptions: { extraAllowedPorts: [origin.port] },
    });
    app = await buildApp({
      config,
      redis,
      db,
      service,
      finalizer,
      logger: log,
      queueWaiting: () => queue.getWaitingCount(),
    });
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });

    expect((await post({ url: target(host()) })).status).toBe(202);
    expect((await post({ url: target(host()) })).status).toBe(202);
    const third = await post({ url: target(host()) });
    expect(third.status).toBe(429);
    expect(third.body.reason).toBe('rate_limited');
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('allows one fresh scan per domain per minute across visitors', async () => {
    const h = host();
    expect((await post({ url: target(h, '/a') })).status).toBe(202);
    const second = await post({ url: target(h, '/b') });
    expect(second.status).toBe(429);
    expect(second.body.reason).toBe('domain_cooldown');
  });

  it('rejects bad input with 400 and a reason', async () => {
    expect((await post({ url: 'file:///etc/passwd' })).status).toBe(400);
    expect((await post({ url: 'http://169.254.169.254/' })).status).toBe(400);
    expect((await post({ nope: 1 })).status).toBe(400);
    expect((await post({ url: 'https://example.com', extra: true })).status).toBe(400);
  });

  it('refuses a denylisted domain', async () => {
    await redis.sadd('denylist', 'blocked.example');
    const res = await post({ url: 'https://www.blocked.example/' });
    expect(res.status).toBe(400);
    expect(res.body.reason).toBe('denylisted');
  });
});

describe('robots.txt', () => {
  it('refuses a scan when the site disallows XRayScanner, and stores the failure', async () => {
    origin.setHandler((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('User-agent: XRayScanner\nDisallow: /\n');
      } else {
        res.writeHead(200);
        res.end('page');
      }
    });
    await startWorker();
    const accepted = await post({ url: target(host(), '/secret') });
    const scanId = accepted.body.scanId as string;
    const frames = await readStream(scanId);
    expect(frames.at(-1)?.event).toEqual({ type: 'error', reason: 'robots_disallowed' });
    expect(origin.requests.map((r) => r.url)).not.toContain('/secret');

    await settle();
    const row = await db
      .selectFrom('scans')
      .selectAll()
      .where('id', '=', scanId)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({ status: 'failed', fail_reason: 'robots_disallowed' });
    expect((await fetch(`${baseUrl}/api/reports/${scanId}`)).status).toBe(404);
  });
});

describe('the finalizer', () => {
  it('stores the report even when no browser ever connected', async () => {
    await startWorker();
    const accepted = await post({ url: target(host()) });
    await expect
      .poll(async () => {
        const row = await db
          .selectFrom('scans')
          .select('status')
          .where('id', '=', accepted.body.scanId as string)
          .executeTakeFirst();
        return row?.status;
      })
      .toBe('done');
  });

  it('picks up a running scan again after the API restarts', async () => {
    const accepted = await post({ url: target(host()) });
    const scanId = accepted.body.scanId as string;
    // The "API" goes away while the scan is still waiting for a worker.
    await app.close();
    finalizer = new Finalizer({ redis, db, log });
    expect(await finalizer.recover()).toBe(1);
    await startWorker();
    await expect
      .poll(async () => {
        const row = await db
          .selectFrom('scans')
          .select('status')
          .where('id', '=', scanId)
          .executeTakeFirst();
        return row?.status;
      })
      .toBe('done');
    await finalizer.stop();
    // afterEach closes the old app instance again, which is harmless.
    app = await buildApp({
      config,
      redis,
      db,
      service,
      finalizer: new Finalizer({ redis, db, log }),
      logger: log,
      queueWaiting: () => queue.getWaitingCount(),
    });
  });

  it('marks a scan failed when its stream is gone and no worker will ever finish it', async () => {
    const accepted = await post({ url: target(host()) });
    const scanId = accepted.body.scanId as string;
    await app.close();
    await redis.del(scanStreamKey(scanId));
    finalizer = new Finalizer({ redis, db, log });
    await finalizer.recover();
    const row = await db
      .selectFrom('scans')
      .selectAll()
      .where('id', '=', scanId)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({ status: 'failed', fail_reason: 'internal_error' });
    app = await buildApp({
      config,
      redis,
      db,
      service,
      finalizer: new Finalizer({ redis, db, log }),
      logger: log,
      queueWaiting: () => queue.getWaitingCount(),
    });
  });

  it('records a finished scan only once even if finishing is attempted twice', async () => {
    await startWorker();
    const accepted = await post({ url: target(host()) });
    const scanId = accepted.body.scanId as string;
    await readStream(scanId);
    await settle();
    finalizer.track(scanId);
    await settle();
    const reports = await db
      .selectFrom('reports')
      .selectAll()
      .where('scan_id', '=', scanId)
      .execute();
    expect(reports).toHaveLength(1);
  });
});

describe('health and metrics', () => {
  it('reports healthy and ready, and exposes metrics', async () => {
    expect((await fetch(`${baseUrl}/healthz`)).status).toBe(200);
    expect((await fetch(`${baseUrl}/readyz`)).status).toBe(200);
    const metrics = await (await fetch(`${baseUrl}/metrics`)).text();
    expect(metrics).toContain('xray_scan_requests_total');
    expect(metrics).toContain('xray_queue_waiting');
  });

  it('serves the raw events page outside production', async () => {
    const res = await fetch(`${baseUrl}/dev/raw`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('X-Ray raw events');
  });
});
