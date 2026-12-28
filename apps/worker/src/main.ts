import { loadRuleDir } from '@openhood/detect';
import { createGeo, loadCdnLists, openDbip } from '@openhood/geo';
import {
  assertNoRelaxedPolicyInProduction,
  benchAllowFromEnv,
  createNetContext,
  SystemDnsRecordReader,
  SystemResolver,
} from '@openhood/netguard';
import {
  DENYLIST_KEY,
  ORPHANS_KEY,
  SCAN_QUEUE,
  STREAM_FIELD,
  STREAM_MAX_LEN,
  STREAM_TTL_SECONDS,
  ScanJobSchema,
  decodeEvent,
  scanStreamKey,
  screenshotKey,
  type ScanEvent,
} from '@openhood/shared';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { scannerSuffix } from './browser/flags.js';
import { BrowserPool } from './browser/pool.js';
import { loadWorkerConfig } from './config.js';
import { cruxPost, fetchCrux } from './crux.js';
import { lighthouseQueueClient } from './lighthouse/queue-client.js';
import { recordPage } from './record.js';
import { runScan } from './scan.js';

assertNoRelaxedPolicyInProduction();

const config = loadWorkerConfig();
const log = pino({ level: config.LOG_LEVEL });
// BullMQ's blocking commands need unlimited retries on the connection.
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
const resolver = new SystemResolver();
// Load test only (PLAN.md section 13.1): the target farm's network counts as public on port 80.
const benchAllow = benchAllowFromEnv();
const userAgent = scannerSuffix(config.SCANNER_DOMAIN);
// Rules are read once at start; a bad rule stops the worker here instead of failing scans.
const rules = loadRuleDir();
const dnsReader = new SystemDnsRecordReader();
// Address lookups for hosting and the privacy map. The city database is large (about 125 MB in
// memory), so it is read once per process.
const databases = config.GEO_DB_DIR ? openDbip(config.GEO_DB_DIR) : openDbip();
const geo = createGeo(loadCdnLists(), databases);
// Lighthouse runs in its own worker; scans queue jobs for it (PLAN.md section 9.1).
const lighthouseClient = lighthouseQueueClient(redis);

// One browser for this process, shared by SCAN_CONCURRENCY scans on separate contexts.
const pool = new BrowserPool({
  sandbox: config.CHROME_SANDBOX,
  log,
  onOrphans: (count) => {
    void redis.incrby(ORPHANS_KEY, count).catch(() => undefined);
  },
});

/** Checks an event against the shared schemas, then appends it to the scan's stream. */
async function publish(scanId: string, event: ScanEvent): Promise<void> {
  const decoded = decodeEvent(JSON.stringify(event));
  if (!decoded || decoded.problem) {
    // Our own code produced something the API would refuse. Fail loudly instead of sending it.
    throw new Error(`worker produced an invalid event: ${decoded?.problem ?? 'unreadable'}`);
  }
  const key = scanStreamKey(scanId);
  await redis
    .multi()
    .xadd(key, 'MAXLEN', '~', STREAM_MAX_LEN, '*', STREAM_FIELD, JSON.stringify(event))
    .expire(key, STREAM_TTL_SECONDS)
    .exec();
}

const worker = new Worker(
  SCAN_QUEUE,
  async (bullJob) => {
    const job = ScanJobSchema.parse(bullJob.data);
    await runScan(job, {
      emit: (event) => publish(job.scanId, event),
      makeContext: (denylist) => createNetContext({ resolver, denylist, benchAllow, userAgent }),
      denylist: async () => new Set(await redis.smembers(DENYLIST_KEY)),
      deadlineMs: config.SCAN_DEADLINE_MS,
      record: (url, ctx) =>
        recordPage(url, {
          pool,
          ctx,
          userAgentSuffix: userAgent,
          budgetMs: config.RECORD_BUDGET_MS,
          probe: { paths: rules.probePaths, selectors: rules.probeSelectors },
        }),
      tech: { rules, dns: dnsReader },
      security: { geo, dns: dnsReader },
      speed: {
        runsPerScan: config.LIGHTHOUSE_RUNS,
        lighthouse: lighthouseClient.lighthouse,
        crux: (url, ctx) => fetchCrux(url, { apiKey: config.CRUX_API_KEY, post: cruxPost(ctx) }),
      },
      // Screenshots wait in Redis until the API moves them to object storage.
      storeScreenshot: async (scanId, name, image) => {
        await redis.set(screenshotKey(scanId, name), image, 'EX', STREAM_TTL_SECONDS);
      },
      log,
    });
  },
  {
    connection: redis,
    concurrency: config.SCAN_CONCURRENCY,
    // A job whose worker died is retried once, then fails (PLAN.md section 10.2).
    maxStalledCount: 1,
  },
);

worker.on('failed', (bullJob, error) => {
  log.error({ err: error, jobId: bullJob?.id }, 'job failed');
  // A job that failed outside runScan (for example a stall) still has to end its scan.
  if (bullJob?.id) {
    publish(bullJob.id, { type: 'error', reason: 'internal_error' }).catch(() => undefined);
  }
});
worker.on('error', (error) => log.error({ err: error }, 'worker error'));

log.info(
  {
    concurrency: config.SCAN_CONCURRENCY,
    rules: rules.count,
    rulesetVersion: rules.version,
    ipDatabases: geo.hasDatabases,
  },
  'worker started',
);
if (!geo.hasDatabases) {
  log.warn('DB-IP databases not found (run pnpm geo:download): no network or location lookups');
}

const shutdown = async () => {
  await worker.close();
  await lighthouseClient.queue.close();
  await pool.close();
  await redis.quit();
};
process.on('SIGINT', () => void shutdown().then(() => process.exit(0)));
process.on('SIGTERM', () => void shutdown().then(() => process.exit(0)));
