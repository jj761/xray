import { createEgressProxy, type EgressProxy, type NetContext } from '@openhood/netguard';
import type { LighthouseRun } from '@openhood/shared';
import { killPids, processTree } from '../browser/processes.js';
import { runFromLhr, type LhrLike } from './extract.js';
import {
  assertNoNodeSideFetch,
  LIGHTHOUSE_TIMEOUT_MS,
  lighthouseChromeFlags,
  lighthouseFlags,
} from './settings.js';

// One Lighthouse run (PLAN.md section 9.1): a fresh Chrome behind this run's own egress proxy,
// Lighthouse connected to it over the debugging port, and at the end (or at the hard limit)
// SIGKILL for the whole Chrome process tree. Never throws: every outcome is a run record.

export interface LaunchedChrome {
  pid: number;
  port: number;
}

export interface LighthouseRunDeps {
  launchChrome: (options: { chromePath: string; chromeFlags: string[] }) => Promise<LaunchedChrome>;
  lighthouse: (
    url: string,
    flags: ReturnType<typeof lighthouseFlags>,
  ) => Promise<{ lhr: LhrLike } | undefined>;
  proxyFactory?: (ctx: NetContext) => Promise<EgressProxy>;
  /** Kills a process and everything under it. Defaults to SIGKILL on the /proc tree. */
  killTree?: (pid: number) => void;
  now?: () => number;
}

export interface LighthouseRunOptions {
  ctx: NetContext;
  chromePath: string;
  sandbox: boolean;
  /** Lighthouse's mobile User-Agent, to which the scanner suffix is added. */
  mobileUserAgent: string;
  userAgentSuffix: string;
  timeoutMs?: number;
}

const defaultKillTree = (pid: number): void => {
  // Read the tree first: once the root is gone its children are reparented and harder to find.
  const tree = processTree(pid);
  killPids(tree.length > 0 ? tree : [pid]);
};

class Timeout extends Error {}

export async function runLighthouse(
  url: string,
  options: LighthouseRunOptions,
  deps: LighthouseRunDeps,
): Promise<LighthouseRun> {
  const now = deps.now ?? Date.now;
  const started = now();
  const elapsed = () => Math.max(0, now() - started);
  const fail = (
    reason: Extract<LighthouseRun, { ok: false }>['reason'],
    detail: string,
  ): LighthouseRun => ({
    ok: false,
    reason,
    detail: detail.slice(0, 200),
    durationMs: elapsed(),
  });

  try {
    assertNoNodeSideFetch();
  } catch (error) {
    return fail('internal_error', (error as Error).message);
  }

  let proxy: EgressProxy;
  try {
    proxy = await (deps.proxyFactory ?? ((c) => createEgressProxy(c)))(options.ctx);
  } catch (error) {
    return fail('internal_error', `proxy: ${(error as Error).message}`);
  }

  const timeoutMs = options.timeoutMs ?? LIGHTHOUSE_TIMEOUT_MS;
  let chrome: LaunchedChrome | undefined;
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Timeout()), timeoutMs);
  });
  // The losing side of a race must not become an unhandled rejection.
  deadline.catch(() => undefined);

  const killTree = deps.killTree ?? defaultKillTree;
  try {
    const launching = deps.launchChrome({
      chromePath: options.chromePath,
      chromeFlags: lighthouseChromeFlags(proxy.url, options.sandbox),
    });
    try {
      chrome = await Promise.race([launching, deadline]);
    } catch (error) {
      if (error instanceof Timeout) {
        // A Chrome that comes up after the deadline is killed as soon as it does.
        launching.then((late) => killTree(late.pid)).catch(() => undefined);
        return fail('timeout', `no Chrome after ${timeoutMs} ms`);
      }
      return fail('chrome_failed', (error as Error).message);
    }

    const flags = lighthouseFlags(chrome.port, options.mobileUserAgent, options.userAgentSuffix);
    const running = deps.lighthouse(url, flags);
    running.catch(() => undefined);
    try {
      const result = await Promise.race([running, deadline]);
      if (!result) return fail('internal_error', 'Lighthouse returned no result');
      return runFromLhr(result.lhr, elapsed());
    } catch (error) {
      if (error instanceof Timeout) return fail('timeout', `Lighthouse ran past ${timeoutMs} ms`);
      return fail('internal_error', (error as Error).message);
    }
  } finally {
    clearTimeout(timer);
    if (chrome) killTree(chrome.pid);
    await proxy.close().catch(() => undefined);
  }
}
