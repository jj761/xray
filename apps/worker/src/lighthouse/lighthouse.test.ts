import type { EgressProxy, NetContext } from '@openhood/netguard';
import { LighthouseRunSchema } from '@openhood/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHROME_FLAGS } from '../browser/flags.js';
import { runFromLhr, type LhrLike } from './extract.js';
import { runLighthouse, type LighthouseRunDeps } from './run.js';
import { assertNoNodeSideFetch, lighthouseChromeFlags, lighthouseFlags } from './settings.js';

const lhr = (over: Partial<LhrLike> = {}): LhrLike => ({
  lighthouseVersion: '13.8.0',
  categories: { performance: { score: 0.734 } },
  audits: {
    'first-contentful-paint': { numericValue: 1810.4 },
    'largest-contentful-paint': { numericValue: 3920 },
    'total-blocking-time': { numericValue: 240 },
    'cumulative-layout-shift': { numericValue: 0.08 },
    'speed-index': { numericValue: 4100 },
    'render-blocking-insight': {
      title: 'Render blocking requests',
      score: 0,
      metricSavings: { FCP: 610.2, LCP: 450 },
    },
    'image-delivery-insight': {
      title: 'Improve image delivery',
      score: 0.5,
      metricSavings: { LCP: 0 },
      details: { debugData: { wastedBytes: 183_420.6 } },
    },
  },
  ...over,
});

describe('Lighthouse settings', () => {
  it('runs Chrome headless behind the run proxy with every scanner network flag', () => {
    const flags = lighthouseChromeFlags('http://127.0.0.1:41000', true);
    expect(flags).toContain('--proxy-server=http://127.0.0.1:41000');
    for (const f of CHROME_FLAGS) expect(flags).toContain(f);
    expect(flags).not.toContain('--no-sandbox');
    expect(lighthouseChromeFlags('http://127.0.0.1:41000', false)).toContain('--no-sandbox');
  });

  it('keeps error reporting off and identifies the scanner in the User-Agent', () => {
    const flags = lighthouseFlags(
      9333,
      'Mozilla/5.0 (Linux; Android 11) Mobile',
      'OpenhoodScanner/1.0',
    );
    expect(flags.enableErrorReporting).toBe(false);
    expect(flags.onlyCategories).toEqual(['performance']);
    expect(flags.throttlingMethod).toBe('simulate');
    expect(flags.emulatedUserAgent).toBe(
      'Mozilla/5.0 (Linux; Android 11) Mobile OpenhoodScanner/1.0',
    );
    expect(flags.maxWaitForLoad).toBeLessThan(45_000);
  });

  it('refuses to run when Lighthouse would fetch from Node (Lightrider mode)', () => {
    expect(() => assertNoNodeSideFetch()).not.toThrow();
    (globalThis as { isLightrider?: boolean }).isLightrider = true;
    try {
      expect(() => assertNoNodeSideFetch()).toThrow(/isLightrider/);
    } finally {
      delete (globalThis as { isLightrider?: boolean }).isLightrider;
    }
  });
});

describe('runFromLhr', () => {
  it('keeps the score, the lab metrics and the failing opportunities', () => {
    const run = runFromLhr(lhr(), 12_000);
    expect(run).toEqual({
      ok: true,
      score: 73,
      metrics: { fcpMs: 1810.4, lcpMs: 3920, tbtMs: 240, cls: 0.08, speedIndexMs: 4100 },
      opportunities: [
        {
          id: 'render-blocking-insight',
          title: 'Render blocking requests',
          savingsMs: 610,
          savingsBytes: null,
        },
        {
          id: 'image-delivery-insight',
          title: 'Improve image delivery',
          savingsMs: 0,
          savingsBytes: 183_421,
        },
      ],
      durationMs: 12_000,
      lighthouseVersion: '13.8.0',
    });
    expect(LighthouseRunSchema.safeParse(run).success).toBe(true);
  });

  it('leaves out insights that passed or do not apply, and missing metrics stay null', () => {
    const run = runFromLhr(
      lhr({
        audits: {
          'render-blocking-insight': { score: 1 },
          'image-delivery-insight': { score: null },
          'speed-index': { numericValue: Number.NaN },
        },
      }),
      1,
    );
    expect(run.ok && run.opportunities).toEqual([]);
    expect(run.ok && run.metrics).toEqual({
      fcpMs: null,
      lcpMs: null,
      tbtMs: null,
      cls: null,
      speedIndexMs: null,
    });
  });

  it('reports a page Lighthouse could not score with its error code', () => {
    const run = runFromLhr(
      lhr({
        runtimeError: { code: 'NO_FCP', message: 'no paint' },
        categories: { performance: { score: null } },
      }),
      5,
    );
    expect(run).toEqual({ ok: false, reason: 'page_failed', detail: 'NO_FCP', durationMs: 5 });
    expect(runFromLhr({}, 5)).toMatchObject({ ok: false, detail: 'NO_SCORE' });
  });
});

describe('runLighthouse', () => {
  afterEach(() => vi.useRealTimers());

  const ctx = {} as NetContext;
  const options = {
    ctx,
    chromePath: '/chrome',
    sandbox: true,
    mobileUserAgent: 'UA',
    userAgentSuffix: 'OpenhoodScanner/1.0',
    timeoutMs: 45_000,
  };

  function setup(over: Partial<LighthouseRunDeps> = {}) {
    const proxy = {
      url: 'http://127.0.0.1:41000',
      close: vi.fn(async () => undefined),
    } as unknown as EgressProxy;
    const killed: number[] = [];
    const deps: LighthouseRunDeps = {
      launchChrome: vi.fn(async () => ({ pid: 4242, port: 9333 })),
      lighthouse: vi.fn(async () => ({ lhr: lhr() })),
      proxyFactory: vi.fn(async () => proxy),
      killTree: (pid) => killed.push(pid),
      ...over,
    };
    return { deps, proxy, killed };
  }

  it('launches Chrome behind the proxy, runs Lighthouse on its port, then kills Chrome and closes the proxy', async () => {
    const { deps, proxy, killed } = setup();
    const run = await runLighthouse('https://www.example.com/', options, deps);
    expect(run.ok && run.score).toBe(73);
    expect(deps.launchChrome).toHaveBeenCalledWith({
      chromePath: '/chrome',
      chromeFlags: lighthouseChromeFlags('http://127.0.0.1:41000', true),
    });
    expect(vi.mocked(deps.lighthouse).mock.calls[0]?.[1]).toMatchObject({
      port: 9333,
      enableErrorReporting: false,
    });
    expect(killed).toEqual([4242]);
    expect(proxy.close).toHaveBeenCalled();
  });

  it('kills Chrome at the hard limit when Lighthouse hangs', async () => {
    vi.useFakeTimers();
    const { deps, proxy, killed } = setup({ lighthouse: () => new Promise(() => undefined) });
    const pending = runLighthouse('https://slow.example/', options, deps);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(await pending).toMatchObject({ ok: false, reason: 'timeout' });
    expect(killed).toEqual([4242]);
    expect(proxy.close).toHaveBeenCalled();
  });

  it('kills a Chrome that comes up only after the limit', async () => {
    vi.useFakeTimers();
    let release: (c: { pid: number; port: number }) => void = () => undefined;
    const { deps, killed } = setup({
      launchChrome: () => new Promise((resolve) => (release = resolve)),
    });
    const pending = runLighthouse('https://a.example/', options, deps);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(await pending).toMatchObject({ ok: false, reason: 'timeout' });
    expect(killed).toEqual([]);
    release({ pid: 777, port: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(killed).toEqual([777]);
  });

  it('turns launch and Lighthouse errors into run records', async () => {
    const noChrome = setup({ launchChrome: async () => Promise.reject(new Error('spawn ENOENT')) });
    expect(await runLighthouse('https://a.example/', options, noChrome.deps)).toMatchObject({
      ok: false,
      reason: 'chrome_failed',
      detail: 'spawn ENOENT',
    });
    expect(noChrome.killed).toEqual([]);
    expect(noChrome.proxy.close).toHaveBeenCalled();

    const crash = setup({ lighthouse: async () => Promise.reject(new Error('protocol error')) });
    expect(await runLighthouse('https://a.example/', options, crash.deps)).toMatchObject({
      ok: false,
      reason: 'internal_error',
    });
    expect(crash.killed).toEqual([4242]);

    const empty = setup({ lighthouse: async () => undefined });
    expect(await runLighthouse('https://a.example/', options, empty.deps)).toMatchObject({
      reason: 'internal_error',
    });

    const noProxy = setup({ proxyFactory: async () => Promise.reject(new Error('EADDRINUSE')) });
    expect(await runLighthouse('https://a.example/', options, noProxy.deps)).toMatchObject({
      reason: 'internal_error',
    });
    expect(noProxy.deps.launchChrome).not.toHaveBeenCalled();
  });

  it('does not start when Lightrider mode is on', async () => {
    (globalThis as { isLightrider?: boolean }).isLightrider = true;
    try {
      const { deps } = setup();
      expect(await runLighthouse('https://a.example/', options, deps)).toMatchObject({
        reason: 'internal_error',
      });
      expect(deps.proxyFactory).not.toHaveBeenCalled();
    } finally {
      delete (globalThis as { isLightrider?: boolean }).isLightrider;
    }
  });
});
