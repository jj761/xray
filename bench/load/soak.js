// Soak (PLAN.md section 13.2, 3): 30 minutes at a fixed rate (70% of the throughput measured
// by the ramp, passed as SOAK_RATE scans per minute), with hang, crash and huge at 10% each.
import { scanOnce, summaryWriter } from './lib.js';

const rate = Number(__ENV.SOAK_RATE);
if (!(rate > 0)) throw new Error('Set SOAK_RATE, scans per minute, from the ramp result');

export const options = {
  scenarios: {
    soak: {
      executor: 'constant-arrival-rate',
      // k6 takes whole numbers, so a rate such as 2.4 per minute runs as 24 per 10 minutes.
      rate: Math.round(rate * 10),
      timeUnit: '10m',
      duration: __ENV.SOAK_DURATION || '30m',
      preAllocatedVUs: 40,
      maxVUs: 60,
      gracefulStop: '180s',
    },
  },
};

// 10% each of the three failure sites, the other 70% spread over the ordinary four.
const FAILURES = ['hang', 'crash', 'huge'];
const ORDINARY = ['light', 'heavy', 'slow', 'redirects'];

export default function () {
  const roll = Math.random();
  const site =
    roll < 0.3 ? FAILURES[Math.floor(roll / 0.1)] : ORDINARY[Math.floor(Math.random() * 4)];
  scanOnce(site);
}

export const handleSummary = summaryWriter('soak');
