import { LIGHTHOUSE_QUEUE, type LighthouseJob } from '@openhood/shared';
import { Job, Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { SpeedDeps } from '../scan.js';
import { awaitLighthouse, type JobState, type LighthouseJobHandle } from './await.js';

// The scan worker queues Lighthouse jobs here and waits for them (see awaitLighthouse).

const STATES: Record<string, JobState> = {
  waiting: 'waiting',
  'waiting-children': 'waiting',
  prioritized: 'waiting',
  delayed: 'waiting',
  active: 'active',
  completed: 'completed',
  failed: 'failed',
};

function handle(queue: Queue<LighthouseJob>, job: Job<LighthouseJob>): LighthouseJobHandle {
  const id = job.id as string;
  return {
    state: async () => STATES[await job.getState()] ?? 'gone',
    result: async () => (await Job.fromId(queue, id))?.returnvalue,
    // Only a job that has not started can be removed; an active one is locked by its worker.
    cancel: async () => {
      if ((await job.getState()) !== 'active') await job.remove();
    },
  };
}

export function lighthouseQueueClient(connection: Redis): {
  queue: Queue<LighthouseJob>;
  lighthouse: SpeedDeps['lighthouse'];
} {
  const queue = new Queue<LighthouseJob>(LIGHTHOUSE_QUEUE, { connection });
  return {
    queue,
    lighthouse: async (scanId, url, runs) => {
      const job = await queue.add(
        'run',
        { scanId, url, runs },
        // Results are read within seconds; keep them a few minutes for debugging only.
        { attempts: 1, removeOnComplete: { age: 600 }, removeOnFail: { age: 600 } },
      );
      return awaitLighthouse(handle(queue, job), { runs });
    },
  };
}
