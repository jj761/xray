import {
  ORPHANS_KEY,
  SCREENSHOT_NAMES,
  ScanRequestSchema,
  decodeEvent,
  isScanId,
  isTerminalEvent,
  scanStreamKey,
  screenshotKey,
  type ScanEvent,
  type ScreenshotName,
} from '@openhood/shared';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { Counter, Gauge, Registry } from 'prom-client';
import type { Config } from './config.js';
import type { Db } from './db.js';
import { RAW_EVENTS_PAGE } from './dev-page.js';
import type { Finalizer } from './finalizer.js';
import { loadReport, replayEvents } from './reports.js';
import type { ScanService } from './scan-service.js';
import { screenshotObjectKey, type ObjectStore } from './storage.js';
import { readEntries, sanitizeLastId } from './stream.js';

export interface AppDeps {
  config: Config;
  redis: Redis;
  db: Db;
  service: ScanService;
  finalizer: Finalizer;
  /** Returns the number of scans waiting in the queue (for the metrics endpoint). */
  queueWaiting: () => Promise<number>;
  logger: FastifyBaseLogger;
  /** Object storage for screenshots. Without it screenshots are served from Redis only. */
  store?: ObjectStore;
}

const HEARTBEAT_MS = 15_000;

/** One Server-Sent Events frame. The id lets a browser resume with Last-Event-ID. */
function frame(id: string, event: ScanEvent): string {
  return `id: ${id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, redis, db, service, finalizer } = deps;
  let sseClientCount = 0;
  const app = Fastify({
    loggerInstance: deps.logger,
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 8 * 1024,
  });

  const metrics = new Registry();
  const submitted = new Counter({
    name: 'openhood_scan_requests_total',
    help: 'Scan requests by outcome',
    labelNames: ['outcome'],
    registers: [metrics],
  });
  const sseClients = new Gauge({
    name: 'openhood_sse_clients',
    help: 'Open event stream connections',
    registers: [metrics],
  });
  new Gauge({
    name: 'openhood_queue_waiting',
    help: 'Scans waiting in the queue',
    registers: [metrics],
    async collect() {
      this.set(await deps.queueWaiting());
    },
  });

  new Gauge({
    name: 'openhood_worker_orphans_total',
    help: 'Browser contexts and Chrome processes the worker watchdog had to clean up',
    registers: [metrics],
    async collect() {
      this.set(Number((await redis.get(ORPHANS_KEY)) ?? 0));
    },
  });

  app.setErrorHandler((error, _req, reply) => {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error({ err: error }, 'request failed');
    return reply
      .code(status >= 500 ? 500 : 400)
      .send({ reason: status >= 500 ? 'internal_error' : 'invalid_request' });
  });

  app.get('/healthz', async () => ({ ok: true }));

  app.get('/readyz', async (_req, reply) => {
    try {
      await redis.ping();
      await db.selectFrom('scans').select('id').limit(1).execute();
      return { ok: true };
    } catch (error) {
      app.log.warn({ err: error }, 'readiness check failed');
      return reply.code(503).send({ ok: false });
    }
  });

  // Not exposed through the public proxy (see infra, M9).
  app.get('/metrics', async (_req, reply) => {
    reply.header('content-type', metrics.contentType);
    return metrics.metrics();
  });

  app.post('/api/scans', async (req, reply) => {
    const body = ScanRequestSchema.safeParse(req.body);
    if (!body.success) {
      submitted.inc({ outcome: 'invalid_request' });
      return reply.code(400).send({ reason: 'invalid_request' });
    }
    const result = await service.submit({
      url: body.data.url,
      force: body.data.force === true,
      clientIp: req.ip,
    });
    submitted.inc({
      outcome:
        result.kind === 'rejected'
          ? 'rejected'
          : result.kind === 'limited' || result.kind === 'unavailable'
            ? result.reason
            : result.kind,
    });

    switch (result.kind) {
      case 'rejected':
        return reply.code(400).send({ reason: result.reason });
      case 'cached':
        return reply
          .code(200)
          .send({ scanId: result.scanId, reportId: result.scanId, cached: true });
      case 'accepted':
        return reply.code(202).send({ scanId: result.scanId, cached: false });
      case 'limited':
        return reply
          .code(429)
          .header('retry-after', result.retryAfterSec)
          .send({ reason: result.reason, retryAfter: result.retryAfterSec });
      case 'unavailable':
        return reply
          .code(503)
          .header('retry-after', result.retryAfterSec)
          .send({ reason: result.reason, retryAfter: result.retryAfterSec });
    }
  });

  app.get<{ Params: { id: string } }>('/api/reports/:id', async (req, reply) => {
    if (!isScanId(req.params.id)) return reply.code(404).send({ reason: 'not_found' });
    const report = await loadReport(db, req.params.id);
    if (!report) return reply.code(404).send({ reason: 'not_found' });
    return reply.header('cache-control', 'public, max-age=60').send(report);
  });

  // Screenshots: object storage once the scan is stored, Redis while it is still running.
  app.get<{ Params: { id: string; name: string } }>(
    '/api/scans/:id/screenshots/:name',
    async (req, reply) => {
      const { id } = req.params;
      const name = req.params.name.replace(/\.webp$/, '') as ScreenshotName;
      if (!isScanId(id) || !req.params.name.endsWith('.webp') || !SCREENSHOT_NAMES.includes(name)) {
        return reply.code(404).send({ reason: 'not_found' });
      }
      let image = deps.store ? await deps.store.get(screenshotObjectKey(id, name)) : null;
      // A stored screenshot never changes; one still in Redis may yet be replaced or dropped.
      let cache = 'public, max-age=31536000, immutable';
      if (!image) {
        image = await redis.getBuffer(screenshotKey(id, name));
        cache = 'no-store';
      }
      if (!image) return reply.code(404).send({ reason: 'not_found' });
      return reply
        .header('content-type', 'image/webp')
        .header('cache-control', cache)
        .header('x-content-type-options', 'nosniff')
        .send(image);
    },
  );

  app.get<{ Params: { id: string }; Querystring: { lastEventId?: string } }>(
    '/api/scans/:id/events',
    async (req, reply) => {
      const scanId = req.params.id;
      if (!isScanId(scanId)) return reply.code(404).send({ reason: 'not_found' });

      const live = (await redis.exists(scanStreamKey(scanId))) === 1;
      let replay: ScanEvent[] | undefined;
      if (!live) {
        replay = await replayEvents(db, scanId);
        if (!replay) return reply.code(404).send({ reason: 'not_found' });
      }
      if (sseClientCount >= config.MAX_SSE_CLIENTS) {
        return reply.code(503).header('retry-after', 5).send({ reason: 'busy', retryAfter: 5 });
      }

      const lastId = sanitizeLastId(req.headers['last-event-id'] ?? req.query.lastEventId);

      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        // Tells a reverse proxy not to hold events back in a buffer.
        'x-accel-buffering': 'no',
      });
      res.write('retry: 3000\n\n');

      sseClientCount++;
      sseClients.set(sseClientCount);
      let closed = false;
      // A dedicated connection: a blocking read must not hold up other commands.
      const conn = live ? redis.duplicate() : undefined;
      const onClose = () => {
        if (closed) return;
        closed = true;
        sseClientCount--;
        sseClients.set(sseClientCount);
        conn?.disconnect();
      };
      req.raw.on('close', onClose);

      try {
        if (replay) {
          // Replay ids are 1-0, 2-0 and so on, so a client that reconnects mid replay resumes.
          const resumeAfter = /^(\d{1,4})-0$/.exec(lastId)?.[1];
          const from = resumeAfter === undefined ? 0 : Number(resumeAfter);
          replay.forEach((event, i) => {
            if (i + 1 > from && !closed) res.write(frame(`${i + 1}-0`, event));
          });
        } else if (conn) {
          let last = lastId;
          let finished = false;
          while (!closed && !finished) {
            const entries = await readEntries(conn, scanId, last, HEARTBEAT_MS);
            if (entries === null) {
              res.write(': ping\n\n');
              continue;
            }
            for (const entry of entries) {
              last = entry.id;
              const decoded = decodeEvent(entry.raw);
              if (!decoded) continue;
              if (decoded.problem)
                app.log.warn(
                  { scanId, problem: decoded.problem },
                  'replaced an invalid scan event',
                );
              res.write(frame(entry.id, decoded.event));
              if (isTerminalEvent(decoded.event)) {
                finished = true;
                break;
              }
            }
          }
        }
      } catch (error) {
        // A read that fails because the client left is expected; anything else is logged.
        if (!closed) app.log.warn({ err: error, scanId }, 'event stream ended with an error');
      } finally {
        onClose();
        res.end();
      }
    },
  );

  if (config.NODE_ENV !== 'production') {
    app.get('/dev/raw', async (_req, reply) => reply.type('text/html').send(RAW_EVENTS_PAGE));
  }

  app.addHook('onClose', async () => {
    await finalizer.stop();
  });

  return app;
}
