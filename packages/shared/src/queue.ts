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
