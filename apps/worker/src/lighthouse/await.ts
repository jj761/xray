import {
  LIGHTHOUSE_MAX_QUEUE_WAIT_MS,
  LIGHTHOUSE_RUN_TIMEOUT_MS,
  LighthouseResultSchema,
  type LighthouseResult,
} from '@openhood/shared';

// The scan worker's side of a Lighthouse job (IMPLEMENTATION_PLAN P1). The scan deadline covers
// everything except Lighthouse. Lighthouse gets its own two limits: how long the job may wait
// for the single Lighthouse slot, and, once it runs, how long its runs may take. A job that
// never started is removed from the queue so it does not run for a scan that gave up.

/** Margin per run on top of the hard run limit: proxy setup, Chrome start, cleanup. */
export const RUN_MARGIN_MS = 10_000;

export type JobState = 'waiting' | 'active' | 'completed' | 'failed' | 'gone';

export interface LighthouseJobHandle {
  state(): Promise<JobState>;
  /** The job's return value once completed. */
  result(): Promise<unknown>;
  /** Removes the job if it has not started. */
  cancel(): Promise<void>;
}

export type AwaitOutcome =
  | { kind: 'done'; runs: LighthouseResult }
  | { kind: 'queue_timeout' }
  | { kind: 'run_timeout' }
  | { kind: 'failed'; detail: string };

export interface AwaitOptions {
  runs: number;
  queueWaitMs?: number;
  runTimeoutMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function awaitLighthouse(
  job: LighthouseJobHandle,
  options: AwaitOptions,
): Promise<AwaitOutcome> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const pollMs = options.pollMs ?? 500;
  const queueWaitMs = options.queueWaitMs ?? LIGHTHOUSE_MAX_QUEUE_WAIT_MS;
  const runBudgetMs =
    options.runs * ((options.runTimeoutMs ?? LIGHTHOUSE_RUN_TIMEOUT_MS) + RUN_MARGIN_MS);
  const queuedAt = now();
  let startedAt: number | null = null;

  for (;;) {
    let state: JobState;
    try {
      state = await job.state();
    } catch (error) {
      return { kind: 'failed', detail: `state: ${(error as Error).message}` };
    }
    if (state === 'completed') {
      const parsed = LighthouseResultSchema.safeParse(await job.result().catch(() => null));
      return parsed.success
        ? { kind: 'done', runs: parsed.data }
        : { kind: 'failed', detail: 'unreadable result' };
    }
    if (state === 'failed' || state === 'gone') return { kind: 'failed', detail: state };
    if (state === 'active' && startedAt === null) startedAt = now();

    if (startedAt === null && now() - queuedAt >= queueWaitMs) {
      await job.cancel().catch(() => undefined);
      // It may have started just now; then it runs on, but nobody waits for it.
      return { kind: 'queue_timeout' };
    }
    if (startedAt !== null && now() - startedAt >= runBudgetMs) return { kind: 'run_timeout' };
    await sleep(pollMs);
  }
}
