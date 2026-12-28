import {
  DENYLIST_KEY,
  SCAN_QUEUE,
  type ScanJob,
  LIGHTHOUSE_QUEUE,
  type LighthouseJob,
} from '@openhood/shared';
import { assertNoRelaxedPolicyInProduction, benchAllowFromEnv } from '@openhood/netguard';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb, createPool } from './db.js';
import { Finalizer } from './finalizer.js';
import { runMigrations } from './migrate.js';
import { scheduleRetention } from './retention.js';
import { ScanService } from './scan-service.js';
import { createS3Store } from './storage.js';

// Production must run with the strict network policy only (PLAN.md section 6.8).
assertNoRelaxedPolicyInProduction();

const config = loadConfig();
const logger = pino({ level: config.LOG_LEVEL });
const pool = createPool(config.DATABASE_URL);
const db = createDb(pool);
const redis = new Redis(config.REDIS_URL);
const queue = new Queue<ScanJob>(SCAN_QUEUE, { connection: redis });
const lighthouseQueue = new Queue<LighthouseJob>(LIGHTHOUSE_QUEUE, { connection: redis });

// Migrations run on every start (PLAN.md section 15.3).
const applied = await runMigrations(pool);

// The worker has no database access, so the API publishes the denylist to Redis.
const denied = await db.selectFrom('denylist').select('domain').execute();
await redis.del(DENYLIST_KEY);
if (denied.length > 0) await redis.sadd(DENYLIST_KEY, ...denied.map((d) => d.domain));

const store = createS3Store(config);
await store.ensureBucket();

const finalizer = new Finalizer({ redis, db, log: logger, store });
const service = new ScanService({
  config,
  redis,
  db,
  queue,
  lighthouseQueue,
  finalizer,
  log: logger,
  // Load test only; benchAllowFromEnv refuses it in production as well.
  bench: benchAllowFromEnv() !== undefined,
});
const app = await buildApp({
  config,
  redis,
  db,
  finalizer,
  service,
  logger,
  store,
  queueWaiting: () => queue.getWaitingCount(),
});

const resumed = await finalizer.recover();
// Deletes reports older than 90 days (the privacy page promise), now and every 6 hours.
const stopRetention = scheduleRetention({ db, store, log: logger });
logger.info({ migrationsApplied: applied, scansResumed: resumed }, 'api starting');

const shutdown = async () => {
  stopRetention();
  await app.close();
  await queue.close();
  await lighthouseQueue.close();
  await redis.quit();
  await pool.end();
};
process.on('SIGINT', () => void shutdown().then(() => process.exit(0)));
process.on('SIGTERM', () => void shutdown().then(() => process.exit(0)));

await app.listen({ port: config.PORT, host: config.HOST });
