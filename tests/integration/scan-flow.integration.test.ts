import { createNetContext } from '@openhood/netguard';
import { FakeResolver, startOrigin, type Origin } from '@openhood/netguard/testing';
import { CRUX_NOT_CONFIGURED, cruxMissing } from '@openhood/analyzers';
import { createGeo, loadCdnLists } from '@openhood/geo';
import { FakeDnsRecordReader } from '@openhood/netguard';
import {
  LIGHTHOUSE_QUEUE,
  SCAN_QUEUE,
  ScanJobSchema,
  newScanId,
  scanStreamKey,
  screenshotKey,
  type LighthouseJob,
  type LighthouseRun,
  type ScanEvent,
  type ScanJob,
} from '@openhood/shared';
import { sampleCapture } from '@openhood/shared/testing';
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
import {
  createS3Store,
  screenshotObjectKey,
  type ObjectStore,
} from '../../apps/api/src/storage.js';
import { appendEvent } from '../../apps/api/src/stream.js';
import type { RecordResult } from '../../apps/worker/src/record.js';
import { lighthouseQueueClient } from '../../apps/worker/src/lighthouse/queue-client.js';
import { runScan, type ScanDeps, type SpeedDeps } from '../../apps/worker/src/scan.js';

// The API, the finalizer and a worker run in this process against a real Redis (database 1),
// a real Postgres (openhood_test) and real object storage (SeaweedFS, bucket openhood-test). The
// scanned "website" is a local test origin. Chrome is not part of this suite (it runs in the
// worker image, see pnpm test:browser:docker), so the recording pass is a stand-in that
// returns a fixed capture and two small images, a little later than the quick checks.

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/1';
const DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgres://openhood:openhood_dev_only@127.0.0.1:5432/openhood_test';
const S3_ENDPOINT = process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:8333';

/** The smallest valid WebP file (1x1), with one byte changed per name so the two differ. */
const webp = (tag: number) =>
  Buffer.from([
    0x52,
    0x49,
    0x46,
    0x46,
    0x1a,
    0,
    0,
    0,
    0x57,
    0x45,
    0x42,
    0x50,
    0x56,
    0x50,
    0x38,
    0x4c,
    0x0d,
    0,
    0,
    0,
    0x2f,
    0,
    0,
    0,
    0x10,
    0x07,
    0x10,
    0x11,
    0x11,
    0x88,
    0x88,
    0xfe,
    0x07,
    tag,
  ]);
const DESKTOP_IMAGE = webp(1);
const PHONE_IMAGE = webp(2);

/** Stand-in for the recording pass. */
let recordStandIn: (url: string) => Promise<RecordResult> = async (url) => {
  await new Promise((r) => setTimeout(r, 150));
  const capture = sampleCapture();
  capture.finalUrl = url;
  capture.document = { ...capture.document, url };
  return {
    ok: true,
    capture,
    screenshots: { desktop: DESKTOP_IMAGE, phone: PHONE_IMAGE, missingReason: null },
  };
};
const defaultRecord = recordStandIn;
/** Screenshot names the stand-in worker does not hand over, to test a missing Redis copy. */
let withheld = new Set<string>();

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
let store: ObjectStore;
let nextHost = 0;

const host = () => `site${nextHost++}.example`;
const target = (h: string, path = '/') => `http://${h}:${origin.port}${path}`;

/** Starts the scan worker; with speed, scans queue real Lighthouse jobs on Redis. */
async function startWorker(speed?: SpeedDeps, security?: ScanDeps['security']): Promise<void> {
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
        record: (url) => recordStandIn(url),
        storeScreenshot: async (scanId, name, image) => {
          if (withheld.has(name)) return;
          await redis.set(screenshotKey(scanId, name), image, 'EX', 3600);
        },
        ...(speed ? { speed } : {}),
        ...(security ? { security } : {}),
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
  recordStandIn = defaultRecord;
  withheld = new Set();
  await redis.flushdb();
  await pool.query('truncate scans, reports, denylist, optout_requests cascade');
  config = loadConfig({
    NODE_ENV: 'test',
    REDIS_URL,
    DATABASE_URL,
    MAX_WAITING: '3',
    IP_LIMIT_10MIN: '100',
    IP_LIMIT_DAY: '100',
    S3_ENDPOINT,
    S3_BUCKET: 'openhood-test',
  });
  store = createS3Store(config);
  await store.ensureBucket();
  queue = new Queue<ScanJob>(SCAN_QUEUE, {
    connection: redis.duplicate({ maxRetriesPerRequest: null }),
  });
  await queue.obliterate({ force: true });
  finalizer = new Finalizer({ redis, db, log, store });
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
    store,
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
    // queued, intake, quick, recording; Overview from the quick checks, then the full one.
    expect(frames.map((f) => f.type)).toEqual([
      'status',
      'status',
      'status',
      'status',
      'section',
      'section',
      'done',
    ]);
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
    // Replay sends each stored section once, in its final form.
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

  it('in bench mode, scans the same page again on every forced request and has no domain cooldown', async () => {
    await app.close();
    service = new ScanService({
      config,
      redis,
      db,
      queue,
      finalizer,
      log,
      bench: true,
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
    await startWorker();

    const h = host();
    const url = target(h, '/again');
    const ids: unknown[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await post({ url, force: true });
      expect(res.status).toBe(202);
      ids.push(res.body.scanId);
      await readStream(res.body.scanId as string);
      await settle();
    }
    expect(new Set(ids).size).toBe(3);
    expect((await post({ url: target(h, '/other') })).status).toBe(202);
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
  it('refuses a scan when the site disallows OpenhoodScanner, and stores the failure', async () => {
    origin.setHandler((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('User-agent: OpenhoodScanner\nDisallow: /\n');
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
    expect(metrics).toContain('openhood_scan_requests_total');
    expect(metrics).toContain('openhood_queue_waiting');
  });

  it('serves the raw events page outside production', async () => {
    const res = await fetch(`${baseUrl}/dev/raw`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Openhood raw events');
  });
});

describe('screenshots', () => {
  const shotUrl = (scanId: string, name: string) =>
    `${baseUrl}/api/scans/${scanId}/screenshots/${name}`;

  it('uploads both screenshots to object storage when the scan ends and serves them from there', async () => {
    await startWorker();
    const accepted = await post({ url: target(host()) });
    const scanId = accepted.body.scanId as string;
    await readStream(scanId);
    await settle();

    expect(await store.get(screenshotObjectKey(scanId, 'desktop'))).toEqual(DESKTOP_IMAGE);
    expect(await store.get(screenshotObjectKey(scanId, 'phone'))).toEqual(PHONE_IMAGE);

    // Served from storage even after the Redis copy is gone.
    await redis.del(screenshotKey(scanId, 'desktop'), screenshotKey(scanId, 'phone'));
    const res = await fetch(shotUrl(scanId, 'desktop.webp'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toContain('immutable');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(DESKTOP_IMAGE);

    const report = (await (await fetch(`${baseUrl}/api/reports/${scanId}`)).json()) as {
      sections: { overview: { data: { screenshots: Record<string, string | null> } } };
    };
    expect(report.sections.overview.data.screenshots).toEqual({
      desktop: `/api/scans/${scanId}/screenshots/desktop.webp`,
      phone: `/api/scans/${scanId}/screenshots/phone.webp`,
      missingReason: null,
    });
  });

  it('serves a screenshot from Redis while the scan is still running', async () => {
    const scanId = newScanId();
    await redis.set(screenshotKey(scanId, 'phone'), PHONE_IMAGE, 'EX', 60);
    const res = await fetch(shotUrl(scanId, 'phone.webp'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PHONE_IMAGE);
  });

  it('removes a screenshot from the report when it could not be stored', async () => {
    // The worker reports a desktop image but its Redis copy never arrives (or has expired).
    withheld = new Set(['desktop']);
    await startWorker();
    const accepted = await post({ url: target(host()) });
    const scanId = accepted.body.scanId as string;
    await readStream(scanId);
    await settle();
    expect(await store.get(screenshotObjectKey(scanId, 'desktop'))).toBeNull();
    expect(await store.get(screenshotObjectKey(scanId, 'phone'))).toEqual(PHONE_IMAGE);
    const report = (await (await fetch(`${baseUrl}/api/reports/${scanId}`)).json()) as {
      sections: { overview: { data: { screenshots: Record<string, string | null> } } };
    };
    expect(report.sections.overview.data.screenshots).toEqual({
      desktop: null,
      phone: `/api/scans/${scanId}/screenshots/phone.webp`,
      missingReason: 'screenshot_not_stored',
    });
  });

  it('marks Overview partial and stores no images when the recording pass fails', async () => {
    recordStandIn = async () => ({ ok: false, reason: 'timeout' });
    await startWorker();
    const accepted = await post({ url: target(host()) });
    const scanId = accepted.body.scanId as string;
    const frames = await readStream(scanId);
    expect(frames.at(-2)?.event).toMatchObject({ type: 'section', status: 'partial' });
    await settle();
    expect(await store.get(screenshotObjectKey(scanId, 'desktop'))).toBeNull();
    const res = await fetch(shotUrl(scanId, 'desktop.webp'));
    expect(res.status).toBe(404);
  });

  it.each([
    ['a bad scan id', 'not!an!id', 'desktop.webp'],
    ['an unknown name', 'abcdefghij', 'tablet.webp'],
    ['a missing extension', 'abcdefghij', 'desktop'],
    ['a path escape', 'abcdefghij', '..%2Fdesktop.webp'],
  ])('answers 404 for %s', async (_label, id, name) => {
    const res = await fetch(shotUrl(id, name));
    expect(res.status).toBe(404);
  });
});

describe('the Speed section', () => {
  const run = (score: number): LighthouseRun => ({
    ok: true,
    score,
    metrics: { fcpMs: 800, lcpMs: 1500, tbtMs: 40, cls: 0, speedIndexMs: 1200 },
    opportunities: [],
    durationMs: 9000,
    lighthouseVersion: '13.8.0',
  });

  it('queues a Lighthouse job, waits for its worker and stores Speed with its grade', async () => {
    const jobs: LighthouseJob[] = [];
    const client = lighthouseQueueClient(redis.duplicate({ maxRetriesPerRequest: null }));
    await client.queue.obliterate({ force: true });
    const lighthouseWorker = new Worker<LighthouseJob>(
      LIGHTHOUSE_QUEUE,
      async (job) => {
        jobs.push(job.data);
        return [run(94)];
      },
      { connection: redis.duplicate({ maxRetriesPerRequest: null }), concurrency: 1 },
    );
    try {
      await startWorker({
        runsPerScan: 1,
        lighthouse: client.lighthouse,
        crux: async () => cruxMissing(CRUX_NOT_CONFIGURED),
      });
      const h = host();
      const accepted = await post({ url: target(h, '/fast') });
      const scanId = accepted.body.scanId as string;
      const frames = await readStream(scanId);
      expect(frames.at(-2)?.event).toMatchObject({
        type: 'section',
        section: 'speed',
        status: 'ok',
      });
      expect(jobs).toEqual([{ scanId, url: target(h, '/fast'), runs: 1 }]);

      await settle();
      const report = (await (await fetch(`${baseUrl}/api/reports/${scanId}`)).json()) as {
        sections: { speed: { status: string; data: { lighthouse: { score: number } } } };
        grades: Record<string, string>;
      };
      expect(report.sections.speed.data.lighthouse.score).toBe(94);
      expect(report.grades).toEqual({ speed: 'A' });
    } finally {
      await lighthouseWorker.close(true);
      await client.queue.obliterate({ force: true });
      await client.queue.close();
    }
  });

  it('answers 503 busy when the wait for Lighthouse would be too long', async () => {
    const lighthouseQueue = new Queue<LighthouseJob>(LIGHTHOUSE_QUEUE, {
      connection: redis.duplicate({ maxRetriesPerRequest: null }),
    });
    try {
      await lighthouseQueue.obliterate({ force: true });
      await app.close();
      service = new ScanService({
        config,
        redis,
        db,
        queue,
        lighthouseQueue,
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

      // Recent jobs took 30 s; 2 waiting jobs is 60 s, under the 90 s limit.
      await redis.lpush('stats:lighthouse_durations', '30000', '30000', '30000');
      for (let i = 0; i < 2; i++) {
        await lighthouseQueue.add('run', { scanId: `x${i}`, url: 'https://a.example/', runs: 1 });
      }
      expect((await post({ url: target(host()) })).status).toBe(202);
      // Now 2 jobs plus the waiting scan's future job, plus one more: 4 x 30 s = 120 s.
      await lighthouseQueue.add('run', { scanId: 'x2', url: 'https://a.example/', runs: 1 });
      const refused = await post({ url: target(host()) });
      expect(refused.status).toBe(503);
      expect(refused.body.reason).toBe('busy');
      expect(Number(refused.headers.get('retry-after'))).toBe(30);
    } finally {
      await lighthouseQueue.obliterate({ force: true });
      await lighthouseQueue.close();
    }
  });
});

describe('the Security section', () => {
  it('stores Security with the security and privacy grades', async () => {
    await startWorker(undefined, {
      geo: createGeo(loadCdnLists(), null),
      dns: new FakeDnsRecordReader({}),
    });
    const accepted = await post({ url: target(host(), '/secure') });
    const scanId = accepted.body.scanId as string;
    const frames = await readStream(scanId);
    expect(frames.at(-2)?.event).toMatchObject({ type: 'section', section: 'security' });

    await settle();
    const report = (await (await fetch(`${baseUrl}/api/reports/${scanId}`)).json()) as {
      sections: { security: { status: string; data: { privacyMap: { title: string } } } };
      grades: Record<string, string>;
    };
    expect(report.sections.security.status).toBe('ok');
    expect(report.sections.security.data.privacyMap.title).toMatch(/^Located|^No third-party/);
    expect(Object.keys(report.grades).sort()).toEqual(['privacy', 'security']);
  });
});
