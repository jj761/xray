import type { LighthouseRun } from '@openhood/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  awaitLighthouse,
  RUN_MARGIN_MS,
  type JobState,
  type LighthouseJobHandle,
} from './await.js';

const ok: LighthouseRun = {
  ok: true,
  score: 80,
  metrics: { fcpMs: 1, lcpMs: 1, tbtMs: 1, cls: 0, speedIndexMs: 1 },
  opportunities: [],
  durationMs: 1,
  lighthouseVersion: '13.8.0',
};

/** A job whose state follows a script, one entry per poll; the clock moves 1 s per poll. */
function scripted(states: JobState[], result: unknown = [ok]) {
  let t = 0;
  let i = 0;
  const job: LighthouseJobHandle & { cancel: ReturnType<typeof vi.fn> } = {
    state: async () => states[Math.min(i++, states.length - 1)] as JobState,
    result: async () => result,
    cancel: vi.fn(async () => undefined),
  };
  const clock = { now: () => t, sleep: async (ms: number) => void (t += ms) };
  return { job, clock };
}

const opts = (runs = 1) => ({ runs, queueWaitMs: 5000, runTimeoutMs: 3000, pollMs: 1000 });

describe('awaitLighthouse', () => {
  it('returns the runs once the job completes', async () => {
    const { job, clock } = scripted(['waiting', 'active', 'active', 'completed']);
    expect(await awaitLighthouse(job, { ...opts(), ...clock })).toEqual({
      kind: 'done',
      runs: [ok],
    });
  });

  it('gives up and removes the job when it waits too long for the slot', async () => {
    const { job, clock } = scripted(['waiting']);
    expect(await awaitLighthouse(job, { ...opts(), ...clock })).toEqual({ kind: 'queue_timeout' });
    expect(job.cancel).toHaveBeenCalledOnce();
  });

  it('starts the run allowance only when the job becomes active', async () => {
    // 4 s waiting (under the 5 s queue limit), then active: allowed 3 s + margin per run.
    const states: JobState[] = [
      'waiting',
      'waiting',
      'waiting',
      'waiting',
      ...Array(30).fill('active'),
    ];
    const { job, clock } = scripted(states);
    const out = await awaitLighthouse(job, { ...opts(), ...clock });
    expect(out).toEqual({ kind: 'run_timeout' });
    expect(clock.now()).toBe(4000 + 3000 + RUN_MARGIN_MS);
    expect(job.cancel).not.toHaveBeenCalled();
  });

  it('gives each planned run its own allowance', async () => {
    const states: JobState[] = [...Array(30).fill('active'), 'completed'];
    const { job, clock } = scripted(states);
    // 3 runs: 3 x 13 s = 39 s, so completing after 30 s is in time.
    expect((await awaitLighthouse(job, { ...opts(3), ...clock })).kind).toBe('done');
  });

  it('reports failed, vanished and unreadable jobs', async () => {
    for (const [states, result, detail] of [
      [['failed'], [ok], 'failed'],
      [['gone'], [ok], 'gone'],
      [['completed'], { nope: 1 }, 'unreadable result'],
    ] as const) {
      const { job, clock } = scripted([...states], result);
      expect(await awaitLighthouse(job, { ...opts(), ...clock })).toEqual({
        kind: 'failed',
        detail,
      });
    }
    const broken: LighthouseJobHandle = {
      state: async () => Promise.reject(new Error('redis down')),
      result: async () => null,
      cancel: async () => undefined,
    };
    expect(await awaitLighthouse(broken, opts())).toEqual({
      kind: 'failed',
      detail: 'state: redis down',
    });
  });
});
