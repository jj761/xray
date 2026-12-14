import { z } from 'zod';

// Names and shapes both the API and the worker must agree on.

export const SCAN_QUEUE = 'scans';

/** Redis set of denylisted domains. The API fills it from Postgres; the worker only reads it. */
export const DENYLIST_KEY = 'denylist';

export const ScanJobSchema = z.object({
  scanId: z.string(),
  /** Normalized input URL, already accepted by URL intake in the API. */
  url: z.string(),
  cacheKey: z.string(),
});
export type ScanJob = z.infer<typeof ScanJobSchema>;

/** One Redis Stream per scan carries its events (PLAN.md section 8.3). */
export const scanStreamKey = (scanId: string): string => `scan:${scanId}:events`;
export const STREAM_FIELD = 'event';
export const STREAM_MAX_LEN = 200;
export const STREAM_TTL_SECONDS = 3600;

/** Screenshots the worker takes. The worker has no object storage access, so it hands them
 * to the API through Redis (PLAN.md section 7.2). */
export const SCREENSHOT_NAMES = ['desktop', 'phone'] as const;
export type ScreenshotName = (typeof SCREENSHOT_NAMES)[number];
export const screenshotKey = (scanId: string, name: ScreenshotName): string =>
  `scan:${scanId}:shot:${name}`;
/** Path the API serves a screenshot at. The Overview section stores this path. */
export const screenshotPath = (scanId: string, name: ScreenshotName): string =>
  `/api/scans/${scanId}/screenshots/${name}.webp`;
/** Largest screenshot accepted after encoding. */
export const SCREENSHOT_MAX_BYTES = 600 * 1024;

/** Orphaned browser contexts or Chrome processes found by the worker watchdog (should stay 0). */
export const ORPHANS_KEY = 'metrics:worker_orphans_total';

/** Recent scan durations (milliseconds), newest first, used to estimate Retry-After. */
export const DURATIONS_KEY = 'stats:durations';

/** Lighthouse runs have their own queue and worker, one run at a time (PLAN.md section 9.1). */
export const LIGHTHOUSE_QUEUE = 'lighthouse';

/** Hard limit for one Lighthouse run, enforced with SIGKILL on Chrome (PLAN.md section 9.1). */
export const LIGHTHOUSE_RUN_TIMEOUT_MS = 45_000;
/** Longest a scan waits for its Lighthouse job to start; the API refuses scans beyond it. */
export const LIGHTHOUSE_MAX_QUEUE_WAIT_MS = 90_000;
/** Recent Lighthouse job durations (milliseconds), newest first, for the API's wait estimate. */
export const LIGHTHOUSE_DURATIONS_KEY = 'stats:lighthouse_durations';

export const LighthouseJobSchema = z.object({
  scanId: z.string(),
  /** Final URL of the recording pass, already checked by URL intake and the egress rules. */
  url: z.string(),
  /** Runs in a row, each with a fresh Chrome (1 or 3, from the variance study). */
  runs: z.number().int().min(1).max(3),
});
export type LighthouseJob = z.infer<typeof LighthouseJobSchema>;

/** Why a Lighthouse run produced no score. */
export const LIGHTHOUSE_FAILURES = [
  'timeout',
  'chrome_failed',
  'page_failed',
  'internal_error',
] as const;

/** One Lighthouse run as the worker returns it: only what the Speed section uses. */
export const LighthouseRunSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** Performance score, 0 to 100. */
    score: z.number().min(0).max(100),
    metrics: z.object({
      fcpMs: z.number().nonnegative().nullable(),
      lcpMs: z.number().nonnegative().nullable(),
      tbtMs: z.number().nonnegative().nullable(),
      cls: z.number().nonnegative().nullable(),
      speedIndexMs: z.number().nonnegative().nullable(),
    }),
    opportunities: z
      .array(
        z.object({
          id: z.string().max(60),
          title: z.string().max(120),
          savingsMs: z.number().nonnegative().nullable(),
          savingsBytes: z.number().int().nonnegative().nullable(),
        }),
      )
      .max(20),
    durationMs: z.number().nonnegative(),
    lighthouseVersion: z.string().max(20),
  }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(LIGHTHOUSE_FAILURES),
    /** Lighthouse's error code or a short message, for logs and the section's reason. */
    detail: z.string().max(200),
    durationMs: z.number().nonnegative(),
  }),
]);
export type LighthouseRun = z.infer<typeof LighthouseRunSchema>;

/** What a Lighthouse job returns: one record per run, in order. */
export const LighthouseResultSchema = z.array(LighthouseRunSchema).min(1).max(3);
export type LighthouseResult = z.infer<typeof LighthouseResultSchema>;
