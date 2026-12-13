import {
  assertNoRelaxedPolicyInProduction,
  createNetContext,
  SystemResolver,
} from '@xray/netguard';
import {
  DENYLIST_KEY,
  LIGHTHOUSE_QUEUE,
  LighthouseJobSchema,
  LighthouseRunSchema,
} from '@xray/shared';
import { Worker } from 'bullmq';
import { launch } from 'chrome-launcher';
import { Redis } from 'ioredis';
import lighthouse from 'lighthouse';
import { userAgents } from 'lighthouse/core/config/constants.js';
import { chromium } from 'playwright';
import { pino } from 'pino';
import { scannerSuffix } from './browser/flags.js';
import { loadWorkerConfig } from './config.js';
import { runLighthouse } from './lighthouse/run.js';

// The Lighthouse worker (PLAN.md section 9.1): its own process and container, pinned to its own
// cores, one run at a time. Each job is one run of one URL; the result is the job's return
// value, which the scan worker reads.

assertNoRelaxedPolicyInProduction();

const config = loadWorkerConfig();
const log = pino({ level: config.LOG_LEVEL });
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
const resolver = new SystemResolver();
const userAgentSuffix = scannerSuffix(config.SCANNER_DOMAIN);
// The same Chrome build the recording pass uses.
const chromePath = chromium.executablePath();

const worker = new Worker(
  LIGHTHOUSE_QUEUE,
  async (bullJob) => {
    const job = LighthouseJobSchema.parse(bullJob.data);
    const denylist = new Set(await redis.smembers(DENYLIST_KEY));
    const run = await runLighthouse(
      job.url,
      {
        ctx: createNetContext({ resolver, denylist, userAgent: userAgentSuffix }),
        chromePath,
        sandbox: config.CHROME_SANDBOX,
        mobileUserAgent: userAgents.mobile,
        userAgentSuffix,
      },
      {
        launchChrome: async ({ chromePath: path, chromeFlags }) => {
          const chrome = await launch({ chromePath: path, chromeFlags, logLevel: 'silent' });
          return { pid: chrome.pid, port: chrome.port };
        },
        lighthouse: async (url, flags) => lighthouse(url, flags),
      },
    );
    log.info(
      {
        scanId: job.scanId,
        ok: run.ok,
        durationMs: run.durationMs,
        ...(run.ok ? { score: run.score } : { reason: run.reason, detail: run.detail }),
      },
      'lighthouse run',
    );
    return LighthouseRunSchema.parse(run);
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
