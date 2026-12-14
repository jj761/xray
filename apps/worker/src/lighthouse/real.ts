import { launch } from 'chrome-launcher';
import lighthouse from 'lighthouse';
import { userAgents } from 'lighthouse/core/config/constants.js';
import { chromium } from 'playwright';
import type { LighthouseRunDeps } from './run.js';

// The real Chrome launcher and Lighthouse, shared by the Lighthouse worker and the variance
// study so both measure exactly the same thing.

/** The same Chrome build the recording pass uses. */
export const lighthouseChromePath = (): string => chromium.executablePath();

/** Lighthouse's own mobile User-Agent (the scanner suffix is added per run). */
export const LIGHTHOUSE_MOBILE_UA: string = userAgents.mobile;

export function realLighthouseDeps(): LighthouseRunDeps {
  return {
    launchChrome: async ({ chromePath, chromeFlags }) => {
      const chrome = await launch({ chromePath, chromeFlags, logLevel: 'silent' });
      return { pid: chrome.pid, port: chrome.port };
    },
    lighthouse: async (url, flags) => lighthouse(url, flags),
  };
}
