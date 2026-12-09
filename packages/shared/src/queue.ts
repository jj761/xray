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

/** Recent scan durations (milliseconds), newest first, used to estimate Retry-After. */
export const DURATIONS_KEY = 'stats:durations';
