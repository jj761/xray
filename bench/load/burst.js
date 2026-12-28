// Burst (PLAN.md section 13.2, 2): 100 scan requests in 5 seconds. Expected: many 503 busy,
// no crash, and the queue never longer than MAX_WAITING. A second scenario reads the queue
// length from /metrics every 100 ms while the burst runs.
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';
import { API, SITES, submit, summaryWriter } from './lib.js';

const queueWaiting = new Trend('queue_waiting');
const accepted = new Counter('burst_accepted');

export const options = {
  scenarios: {
    burst: {
      executor: 'constant-arrival-rate',
      rate: 20,
      timeUnit: '1s',
      duration: '5s',
      preAllocatedVUs: 100,
      exec: 'burst',
    },
    watch: {
      executor: 'constant-arrival-rate',
      rate: 10,
      timeUnit: '1s',
      duration: '15s',
      preAllocatedVUs: 5,
      exec: 'watch',
    },
  },
};

export function burst() {
  if (submit(SITES[__ITER % SITES.length], false)) accepted.add(1);
}

export function watch() {
  const res = http.get(`${API}/metrics`, { tags: { name: 'GET /metrics' } });
  const m = /^openhood_queue_waiting (\d+)/m.exec(String(res.body));
  if (m) queueWaiting.add(Number(m[1]));
}

export const handleSummary = summaryWriter('burst');
