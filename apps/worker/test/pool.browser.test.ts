import { spawn } from 'node:child_process';
import { startOrigin, type Origin } from '@openhood/netguard/testing';
import type { Browser } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BrowserPool } from '../src/browser/pool.js';
import {
  HAS_PROC,
  killPids,
  listProcesses,
  processesWith,
  processTree,
  rssOf,
} from '../src/browser/processes.js';
import { recordPage } from '../src/record.js';
import { SANDBOX, SUFFIX, scanContext } from './helpers.js';

// Rule S2: every scan ends within its deadline and leaves nothing behind, even when the page
// hangs the renderer, the renderer crashes, or the whole browser dies.

let origin: Origin;
const pools: BrowserPool[] = [];
/** Profile directories of every browser launched here, to look for leftovers at the end. */
const profiles = new Set<string>();

const newPool = (opts: ConstructorParameters<typeof BrowserPool>[0] = {}) => {
  const p = new BrowserPool({ sandbox: SANDBOX, ...opts });
  pools.push(p);
  return p;
};
const remember = (pool: BrowserPool) => {
  for (const d of pool.profileDirs()) profiles.add(d);
};

beforeAll(async () => {
  origin = await startOrigin((req, res) => {
    if (req.url === '/hang') {
      // A renderer that never yields: load never fires and the page cannot run anything else.
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><body><script>while (true) {}</script></body></html>');
      return;
    }
    if (req.url === '/allocate') {
      // The load test's crash site: allocates memory in a loop until the tab dies.
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        '<html><body><script>const hold = []; for (;;) hold.push(new Array(1e6).fill(hold.length));</script></body></html>',
      );
      return;
    }
    if (req.url === '/commit-then-slow') {
      // The document arrives at once (so the page commits in its renderer), the image never.
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><body>committed<img src="/slow"></body></html>');
      return;
    }
    if (req.url === '/slow') {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html><body>slow</body></html>');
      }, 8000);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><head><title>fine</title></head><body>fine</body></html>');
  });
});

afterEach(() => {
  for (const p of pools) remember(p);
});

afterAll(async () => {
  for (const p of pools) await p.close();
  await origin?.close();
});

const url = (path: string) => `http://site.example:${origin.port}${path}`;
const record = (pool: BrowserPool, path: string, budgetMs = 25_000, extra = {}) =>
  recordPage(url(path), {
    pool,
    ctx: scanContext(origin.port),
    userAgentSuffix: SUFFIX,
    budgetMs,
    idleCapMs: 2000,
    ...extra,
  });

describe('hang', () => {
  it('fails a page that hangs the renderer with timeout inside the deadline, then scans again', async () => {
    const pool = newPool();
    const started = Date.now();
    const result = await record(pool, '/hang', 4000);
    const took = Date.now() - started;
    expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    // Budget 4 s, plus at most 3 s to close the context and a kill if that hangs.
    expect(took).toBeLessThan(4000 + 3000 + 5000);
    expect(pool.stats().activeContexts).toBe(0);

    const next = await record(pool, '/fine');
    expect(next.ok).toBe(true);
    expect(pool.stats().activeContexts).toBe(0);
  });
});

describe('crash', () => {
  it.skipIf(!HAS_PROC)(
    'fails a scan whose renderer crashes, and the next scan succeeds',
    async () => {
      const pool = newPool();
      const browserPid = await pool.browserPid();
      const result = await record(pool, '/commit-then-slow', 20_000, {
        onPage: (page: { once: (e: 'domcontentloaded', f: () => void) => void }) => {
          // Kill the renderer that holds the committed page while load is still pending, which
          // is what a real renderer crash does. (CDP Page.crash had no effect on the CI runner.)
          page.once('domcontentloaded', () => {
            const all = listProcesses();
            const tree = new Set(processTree(browserPid!, all));
            killPids(
              all
                .filter((p) => tree.has(p.pid) && p.cmdline.includes('--type=renderer'))
                .map((p) => p.pid),
            );
          });
        },
      });
      expect(result).toMatchObject({ ok: false, reason: 'internal_error' });
      const next = await record(pool, '/fine');
      expect(next.ok).toBe(true);
    },
  );

  it.skipIf(!HAS_PROC)(
    'kills a page that allocates without end at the renderer limit, fails its scan as over budget, and scans again',
    async () => {
      const pool = newPool();
      const browserPid = await pool.browserPid();
      let peak = 0;
      const sampler = setInterval(() => {
        void rssOf(processTree(browserPid!)).then((rss) => {
          peak = Math.max(peak, rss);
        });
      }, 200);
      let result: Awaited<ReturnType<typeof record>>;
      try {
        result = await record(pool, '/allocate', 20_000);
      } finally {
        clearInterval(sampler);
      }
      expect(result).toMatchObject({ ok: false, reason: 'budget_exceeded' });
      // Without the guard the browser reached 4.5 GB here, and the worker container its 3 GB limit
      // in the load test.
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThan(1.8 * 1024 ** 3);
      const next = await record(pool, '/fine');
      expect(next.ok).toBe(true);
    },
    60_000,
  );

  it('relaunches after the browser process is killed mid scan, and the next scan succeeds', async () => {
    const pool = newPool();
    const pid = await pool.browserPid();
    expect(pid).toBeDefined();
    remember(pool);
    const scanning = record(pool, '/slow', 20_000);
    setTimeout(() => process.kill(pid!, 'SIGKILL'), 1000);
    const result = await scanning;
    expect(result).toMatchObject({ ok: false, reason: 'internal_error' });

    const next = await record(pool, '/fine');
    expect(next.ok).toBe(true);
    expect(pool.stats().launches).toBe(2);
    expect(await pool.browserPid()).not.toBe(pid);
  });
});

describe('recycling', () => {
  it('replaces the browser after the configured number of scans', async () => {
    const pool = newPool({ maxScansPerBrowser: 3 });
    const first = await pool.browserPid();
    remember(pool);
    for (let i = 0; i < 3; i++) {
      const r = await pool.run({}, 5000, async (ctx) => (await ctx.newPage()).title());
      expect(r.ok).toBe(true);
    }
    // The third scan retired the first browser; it is gone and the next scan gets a new one.
    expect(pool.stats().generations).toBe(0);
    const r = await pool.run({}, 5000, async () => 'ok');
    expect(r).toEqual({ ok: true, value: 'ok' });
    expect(pool.stats().launches).toBe(2);
    expect(await pool.browserPid()).not.toBe(first);
  });
});

describe('recycling counts scans, not loads', () => {
  it('counts a recording (desktop and phone load) as one scan', async () => {
    const pool = newPool({ maxScansPerBrowser: 2 });
    const first = await pool.browserPid();
    remember(pool);
    expect((await record(pool, '/fine')).ok).toBe(true);
    // Two loads so far, one scan: the browser is still the first one.
    expect(pool.stats()).toMatchObject({ launches: 1, generations: 1 });
    expect(await pool.browserPid()).toBe(first);
  });
});

describe('watchdog', () => {
  it('closes a context no scan owns, on the second sweep that sees it, and counts it', async () => {
    let reported = 0;
    const pool = newPool({ onOrphans: (n) => (reported += n) });
    await pool.browserPid();
    const gens = (pool as unknown as { generations: Set<{ browser: Browser }> }).generations;
    const browser = [...gens][0]!.browser;
    const orphan = await browser.newContext();
    expect(await pool.sweep()).toBe(0); // first sighting: could be a context being opened
    expect(await pool.sweep()).toBe(1);
    expect(browser.contexts()).not.toContain(orphan);
    expect(reported).toBe(1);
    expect(pool.stats().orphansFound).toBe(1);
  });

  it.skipIf(!HAS_PROC)(
    'kills a leftover process of a browser this pool launched earlier',
    async () => {
      const pool = newPool();
      const firstPid = await pool.browserPid();
      const [dir] = pool.profileDirs();
      expect(dir).toBeDefined();
      const spawnStray = () => {
        // A process that escaped its browser's kill: it still carries that launch's profile dir.
        const child = spawn(
          process.execPath,
          ['-e', 'setTimeout(() => {}, 600000)', '--', 'chrome', `--user-data-dir=${dir}`],
          { stdio: 'ignore' },
        );
        return new Promise<void>((resolve) => child.once('exit', () => resolve()));
      };

      // 1. A stray present when the browser dies is killed with it (the kill also sweeps by
      //    profile directory, in case a child escaped the process group).
      const first = spawnStray();
      await new Promise((r) => setTimeout(r, 300));
      expect(await pool.sweep()).toBe(0); // the browser is live, so this is not a stray yet
      process.kill(firstPid!, 'SIGKILL');
      await expect.poll(() => pool.stats().generations).toBe(0);
      await first;

      // 2. One that appears later is found by the watchdog.
      const second = spawnStray();
      await new Promise((r) => setTimeout(r, 300));
      expect(await pool.sweep()).toBe(1);
      await second;
      expect(processesWith(`--user-data-dir=${dir}`)).toHaveLength(0);
      expect(pool.stats().orphansFound).toBe(1);
    },
  );

  it('never touches the browsers of another pool', async () => {
    const a = newPool();
    const b = newPool();
    await a.browserPid();
    const pidB = await b.browserPid();
    expect(await a.sweep()).toBe(0);
    expect(await a.sweep()).toBe(0);
    expect(() => process.kill(pidB!, 0)).not.toThrow();
  });
});

describe('cleanup', () => {
  it.skipIf(!HAS_PROC)('leaves zero Chrome processes after the pools close', async () => {
    for (const p of pools) remember(p);
    expect(profiles.size).toBeGreaterThanOrEqual(4);
    for (const p of pools) await p.close();
    await new Promise((r) => setTimeout(r, 500));
    const leftovers = [...profiles].flatMap((dir) => processesWith(dir));
    expect(leftovers).toEqual([]);
  });
});
