import { LIGHTHOUSE_RUN_TIMEOUT_MS } from '@openhood/shared';
import { CHROME_FLAGS } from '../browser/flags.js';

// Lighthouse settings (PLAN.md section 9.1) and the guards from the review of Node-side network
// calls in Lighthouse 13.8 (IMPLEMENTATION_PLAN P2, written up in docs/security.md):
//
// - Resource fetches (robots.txt, source maps, llms.txt) go through Chrome over the DevTools
//   protocol (Network.loadNetworkResource), so they use Chrome's proxy. Lighthouse switches to
//   Node's fetch only when global.isLightrider is set (Google's hosted runner), so we refuse to
//   run with it set.
// - Error reports go to Sentry from Node only when enableErrorReporting is on; it is off here.
// - The only other Node connections are to Chrome's own debugging port on loopback.

/** Hard limit for one run, enforced with SIGKILL on the Chrome process tree. */
export const LIGHTHOUSE_TIMEOUT_MS = LIGHTHOUSE_RUN_TIMEOUT_MS;

/** Lighthouse's own waits, kept inside the hard limit so it can report a page error itself. */
export const LIGHTHOUSE_MAX_WAIT_FOR_LOAD_MS = 30_000;
export const LIGHTHOUSE_MAX_WAIT_FOR_FCP_MS = 15_000;

/** Audits listed as opportunities in the Speed section (PLAN.md section 9.3). */
export const OPPORTUNITY_AUDITS = ['render-blocking-insight', 'image-delivery-insight'] as const;

/** Chrome flags for a Lighthouse run: the scanner's network flags plus this run's proxy. */
export function lighthouseChromeFlags(proxyUrl: string, sandbox: boolean): string[] {
  return [
    '--headless=new',
    `--proxy-server=${proxyUrl}`,
    ...CHROME_FLAGS,
    ...(sandbox ? [] : ['--no-sandbox']),
  ];
}

/**
 * Lighthouse flags: default mobile config with simulated throttling, performance only. The
 * User-Agent is Lighthouse's own mobile one with the scanner suffix, so site owners can tell the
 * run apart from real visitors (PLAN.md section 6.6).
 */
export function lighthouseFlags(port: number, mobileUserAgent: string, userAgentSuffix: string) {
  return {
    port,
    output: 'json' as const,
    logLevel: 'error' as const,
    onlyCategories: ['performance'],
    throttlingMethod: 'simulate' as const,
    maxWaitForLoad: LIGHTHOUSE_MAX_WAIT_FOR_LOAD_MS,
    maxWaitForFcp: LIGHTHOUSE_MAX_WAIT_FOR_FCP_MS,
    disableFullPageScreenshot: true,
    enableErrorReporting: false,
    emulatedUserAgent: `${mobileUserAgent} ${userAgentSuffix}`,
  };
}

/** Throws when Lighthouse would fetch resources from Node instead of through Chrome. */
export function assertNoNodeSideFetch(): void {
  if ((globalThis as { isLightrider?: unknown }).isLightrider) {
    throw new Error(
      'Refusing to run Lighthouse with global.isLightrider set: it fetches from Node',
    );
  }
}
