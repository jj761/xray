import {
  assertNoRelaxedPolicyInProduction,
  benchAllowFromEnv,
  createNetContext,
  SystemResolver,
} from '@openhood/netguard';
import {
  DENYLIST_KEY,
  LIGHTHOUSE_DURATIONS_KEY,
  LIGHTHOUSE_QUEUE,
  LighthouseJobSchema,
  LighthouseResultSchema,
  type LighthouseRun,
} from '@openhood/shared';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { scannerSuffix } from './browser/flags.js';
import { loadWorkerConfig } from './config.js';
import {
  LIGHTHOUSE_MOBILE_UA,
  lighthouseChromePath,
  realLighthouseDeps,
} from './lighthouse/real.js';
import { runLighthouse } from './lighthouse/run.js';

// The Lighthouse worker (PLAN.md section 9.1): its own process and container, pinned to its own
// cores, one job at a time. A job is 1 or 3 runs of one URL, each with a fresh Chrome; the list
// of runs is the job's return value, which the scan worker reads. The job's duration goes to a
// short Redis list that the API uses to estimate the wait for a Lighthouse slot.

assertNoRelaxedPolicyInProduction();

const config = loadWorkerConfig();
const log = pino({ level: config.LOG_LEVEL });
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
const resolver = new SystemResolver();
// Load test only (PLAN.md section 13.1): the target farm's network counts as public on port 80.
const benchAllow = benchAllowFromEnv();
const userAgentSuffix = scannerSuffix(config.SCANNER_DOMAIN);
const chromePath = lighthouseChromePath();
const deps = realLighthouseDeps();

const worker = new Worker(
  LIGHTHOUSE_QUEUE,
  async (bullJob) => {
    const job = LighthouseJobSchema.parse(bullJob.data);
    const denylist = new Set(await redis.smembers(DENYLIST_KEY));
    // One network context per job, like one per scan: each name is resolved and checked once.
    const ctx = createNetContext({
      resolver,
      denylist,
      benchAllow,
      userAgent: userAgentSuffix,
    });
    const started = Date.now();
    const runs: LighthouseRun[] = [];
    try {
      for (let i = 0; i < job.runs; i++) {
        const run = await runLighthouse(
          job.url,
          {
            ctx,
            chromePath,
            sandbox: config.CHROME_SANDBOX,
            mobileUserAgent: LIGHTHOUSE_MOBILE_UA,
            userAgentSuffix,
          },
          deps,
        );
        runs.push(run);
        log.info(
          {
            scanId: job.scanId,
            run: i + 1,
            ok: run.ok,
            durationMs: run.durationMs,
            ...(run.ok ? { score: run.score } : { reason: run.reason, detail: run.detail }),
          },
          'lighthouse run',
        );
        // A page that failed once will fail again; do not spend the next runs on it.
        if (!run.ok) break;
      }
    } finally {
      await ctx.close();
    }
    await redis
      .multi()
      .lpush(LIGHTHOUSE_DURATIONS_KEY, String(Date.now() - started))
      .ltrim(LIGHTHOUSE_DURATIONS_KEY, 0, 49)
      .exec()
      .catch(() => undefined);
    return LighthouseResultSchema.parse(runs);
  },
  {
    connection: redis,
    concurrency: 1,
    // A run whose worker died is not retried: the scan reports the Speed section as failed.
    maxStalledCount: 0,
  },
);

worker.on('error', (error) => log.error({ err: error }, 'lighthouse worker error'));
log.info({ chromePath }, 'lighthouse worker started');

const shutdown = async () => {
  await worker.close();
  await redis.quit();
};
process.on('SIGINT', () => void shutdown().then(() => process.exit(0)));
process.on('SIGTERM', () => void shutdown().then(() => process.exit(0)));
