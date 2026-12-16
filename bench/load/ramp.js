// Ramp (PLAN.md section 13.2, 1): 1, 2, 4, 8, 12 and 20 clients, each submitting a forced scan of a random
// farm site and reading its event stream to the end, then starting the next one.
import { pickSite, scanOnce, summaryWriter } from './lib.js';

const STEP = __ENV.STEP || '3m';
const LEVELS = [1, 2, 4, 8, 12, 20];

export const options = {
  scenarios: {
    ramp: {
      executor: 'ramping-vus',
      startVUs: 1,
      // A short step up, then the level held for STEP, so each level is measured on its own.
      stages: LEVELS.flatMap((target) => [
        { duration: '5s', target },
        { duration: STEP, target },
      ]),
      gracefulRampDown: '180s',
      gracefulStop: '180s',
    },
  },
};

export default function () {
  scanOnce(pickSite());
}

export const handleSummary = summaryWriter('ramp');
