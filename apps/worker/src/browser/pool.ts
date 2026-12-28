import {
  chromium,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type BrowserServer,
} from 'playwright';
import { CHROME_FLAGS, DEAD_PROXY } from './flags.js';
import {
  HAS_PROC,
  killPids,
  listProcesses,
  processTree,
  processesWith,
  rssOf,
  userDataDirOf,
} from './processes.js';

// The browser pool (PLAN.md section 10.2, rule S2).
//
// One Chromium per worker process serves SCAN_CONCURRENCY scans, each in its own fresh context.
// A "generation" is one launched browser. A generation is retired (closed once its last scan
// ends) after 50 scans or when its process tree uses more than 1.5 GB, and the next scan
// launches a new one. If a context will not close within 3 s, the whole generation is killed
// as a process tree; scans sharing it fail and the next scan gets a new browser.
//
// The browser is started with launchServer and then connected to, because only a BrowserServer
// exposes the process, and the pool needs the process to measure memory and to kill the tree.
// The server's websocket listens on loopback under a random path; page traffic can never reach
// it, because all page traffic goes to the egress proxy (loopback included, see flags.ts).

export interface PoolOptions {
  maxScansPerBrowser?: number;
  maxTreeRssBytes?: number;
  rssIntervalMs?: number;
  /** One renderer process above this is killed (default 1 GiB). See guardRenderers. */
  rendererRssLimitBytes?: number;
  /**
   * How often renderers are checked against that limit (default 250 ms). A page can allocate
   * close to 1 GB a second on a fast machine, so a slower check lets it far past the limit.
   */
  rendererCheckIntervalMs?: number;
  watchdogIntervalMs?: number;
  closeTimeoutMs?: number;
  /** Chrome sandbox. On in production; only a test may turn it off where it cannot work. */
  sandbox?: boolean;
  /** Called with the number of orphans the watchdog found (should always stay at zero). */
  onOrphans?: (count: number) => void;
  log?: { warn: (obj: object, msg: string) => void; info?: (obj: object, msg: string) => void };
}

export type RunOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; reason: 'timeout' | 'crashed' | 'too_much_memory'; error?: unknown };

export interface PoolStats {
  generations: number;
  launches: number;
  activeContexts: number;
  /** Process tree RSS of the current browser, from the last sample. */
  rssBytes: number;
  orphansFound: number;
}

interface Generation {
  id: number;
  server: BrowserServer;
  browser: Browser;
  pid: number | undefined;
  /** --user-data-dir of this launch. Unique, so it identifies every process of the launch. */
  profileDir: string | null;
  userAgent: string;
  scans: number;
  active: Set<BrowserContext>;
  retiring: boolean;
  dead: boolean;
  rssBytes: number;
  /** Renderers of this browser the memory guard has killed. */
  memoryKills: number;
}

class TimeoutError extends Error {}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(`timed out after ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export class BrowserPool {
  private readonly maxScans: number;
  private readonly maxRss: number;
  private readonly closeTimeoutMs: number;
  private readonly sandbox: boolean;
  private current: Promise<Generation> | undefined;
  /** The generation `current` resolved to, so retiring it can drop `current` at once. */
  private currentGen: Generation | undefined;
  private readonly generations = new Set<Generation>();
  private nextId = 1;
  private launches = 0;
  private orphansFound = 0;
  private readonly rendererLimit: number;
  private guarding = false;
  /** Profile directories of every browser this pool launched, live or not. */
  private readonly launchedProfiles = new Set<string>();
  /** Contexts seen untracked on the previous watchdog sweep. */
  private suspects = new Set<BrowserContext>();
  private readonly timers: NodeJS.Timeout[] = [];
  private closed = false;

  constructor(private readonly options: PoolOptions = {}) {
    this.maxScans = options.maxScansPerBrowser ?? 50;
    this.maxRss = options.maxTreeRssBytes ?? 1.5 * 1024 ** 3;
    this.closeTimeoutMs = options.closeTimeoutMs ?? 3000;
    this.sandbox = options.sandbox ?? true;
    const rssTimer = setInterval(() => void this.sampleRss(), options.rssIntervalMs ?? 5000);
    const watchdog = setInterval(() => void this.sweep(), options.watchdogIntervalMs ?? 30_000);
    this.rendererLimit = options.rendererRssLimitBytes ?? 1024 ** 3;
    const guard = setInterval(
      () => void this.guardRenderers(),
      options.rendererCheckIntervalMs ?? 250,
    );
    rssTimer.unref();
    watchdog.unref();
    guard.unref();
    this.timers.push(rssTimer, watchdog, guard);
  }

  stats(): PoolStats {
    let active = 0;
    for (const g of this.generations) active += g.active.size;
    const live = [...this.generations].find((g) => !g.retiring && !g.dead);
    return {
      generations: this.generations.size,
      launches: this.launches,
      activeContexts: active,
      rssBytes: live?.rssBytes ?? 0,
      orphansFound: this.orphansFound,
    };
  }

  /** Profile directories of live browsers. Tests use them to look for leftover processes. */
  profileDirs(): string[] {
    return [...this.generations].map((g) => g.profileDir).filter((d): d is string => d !== null);
  }

  /** The stock User-Agent of the current browser (launching it if needed). */
  async userAgent(): Promise<string> {
    return (await this.generation()).userAgent;
  }

  /** The current browser's root process id. For tests that simulate a crash. */
  async browserPid(): Promise<number | undefined> {
    return (await this.generation()).pid;
  }

  /**
   * Runs fn on a fresh context with a time budget (one scan, or with sameScan a further load
   * of the scan that ran before). When the budget runs out, the context is
   * closed (which makes every pending call in fn fail) and the outcome is `timeout`. If the
   * browser dies during fn, the outcome is `crashed`. The context is always closed afterwards.
   */
  async run<T>(
    contextOptions: BrowserContextOptions,
    budgetMs: number,
    fn: (context: BrowserContext, userAgent: string) => Promise<T>,
    options: { sameScan?: boolean; moreLoads?: boolean } = {},
  ): Promise<RunOutcome<T>> {
    if (this.closed) throw new Error('browser pool is closed');
    const gen = await this.generation();
    // The recycle limit counts scans. A scan's second load (the phone screenshot) passes
    // sameScan so one scan is counted once.
    if (!options.sameScan) gen.scans++;
    const killsBefore = gen.memoryKills;
    let context: BrowserContext;
    try {
      context = await gen.browser.newContext(contextOptions);
    } catch (error) {
      this.retire(gen, !gen.browser.isConnected());
      await this.afterScan(gen);
      return { ok: false, reason: 'crashed', error };
    }
    gen.active.add(context);

    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;
    const expiry = new Promise<'expired'>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        resolve('expired');
      }, budgetMs);
    });

    let outcome: RunOutcome<T>;
    const work = fn(context, gen.userAgent);
    // fn may reject after we stop waiting for it (its context is closed under it). Keep that
    // rejection from surfacing as an unhandled one.
    work.catch(() => undefined);
    try {
      const winner = await Promise.race([work, expiry]);
      if (winner === 'expired' && timedOut) outcome = { ok: false, reason: 'timeout' };
      // A result produced while the browser died cannot be trusted (navigation may resolve
      // with no response when the connection drops), so it counts as a crash.
      else if (!gen.browser.isConnected()) outcome = { ok: false, reason: 'crashed' };
      else outcome = { ok: true, value: winner as T };
    } catch (error) {
      outcome = { ok: false, reason: timedOut ? 'timeout' : 'crashed', error };
    } finally {
      clearTimeout(timer);
    }
    // The memory guard killed a renderer during this run: the page, not the browser, failed.
    // (With two scans in one browser only the one whose page crashed gets here, because a
    // renderer serves one site.) The browser stays in service.
    if (!outcome.ok && outcome.reason === 'crashed' && gen.memoryKills > killsBefore) {
      outcome = { ok: false, reason: 'too_much_memory', error: outcome.error };
    }
    // A browser that crashed under a scan is not trusted again: no new scans go to it, and it
    // is closed as soon as the scans still on it finish.
    if (!outcome.ok && outcome.reason === 'crashed') this.retire(gen, !gen.browser.isConnected());

    await this.closeContext(gen, context);
    // With moreLoads the scan is not over (its phone load comes next), so the browser must not
    // be recycled under it yet; the next load or the next scan checks the limit again.
    await this.afterScan(gen, options.moreLoads === true);
    return outcome;
  }

  /** Closes everything. Every Chrome process of this pool is gone when this resolves. */
  async close(): Promise<void> {
    this.closed = true;
    for (const t of this.timers) clearInterval(t);
    this.current = undefined;
    this.currentGen = undefined;
    await Promise.all([...this.generations].map((g) => this.kill(g)));
  }

  private async closeContext(gen: Generation, context: BrowserContext): Promise<void> {
    try {
      if (!gen.dead) await withTimeout(context.close(), this.closeTimeoutMs);
    } catch (error) {
      // A context that will not close means the browser is stuck. Kill the whole tree.
      this.options.log?.warn(
        { err: error, generation: gen.id },
        'context close hung, killing browser',
      );
      await this.kill(gen);
    } finally {
      gen.active.delete(context);
    }
  }

  private async afterScan(gen: Generation, scanContinues = false): Promise<void> {
    if (!scanContinues && (gen.scans >= this.maxScans || gen.rssBytes > this.maxRss)) {
      this.retire(gen);
    }
    if (gen.retiring && gen.active.size === 0) await this.kill(gen);
  }

  /** Stops handing out this generation. It is killed when its last scan ends. */
  private retire(gen: Generation, dead = false): void {
    gen.retiring = true;
    if (dead) gen.dead = true;
    // Drop it as the current browser so the next scan relaunches.
    if (this.currentGen === gen) {
      this.current = undefined;
      this.currentGen = undefined;
    }
  }

  private async kill(gen: Generation): Promise<void> {
    if (!this.generations.has(gen)) return;
    this.generations.delete(gen);
    this.retire(gen, true);
    const tree = gen.pid !== undefined ? processTree(gen.pid) : [];
    try {
      // Playwright kills the whole process group (Linux) or tree (Windows) and waits for it.
      await withTimeout(gen.server.kill(), 5000);
    } catch (error) {
      this.options.log?.warn({ err: error, generation: gen.id }, 'browser kill timed out');
    }
    // Anything that escaped the group (it should not happen) is killed by pid.
    killPids(tree);
    if (gen.profileDir !== null) killPids(processesWith(gen.profileDir));
  }

  private generation(): Promise<Generation> {
    if (!this.current) {
      const launching = this.launch();
      this.current = launching;
      launching.then(
        (gen) => {
          // It may already have died or been retired while launching.
          if (this.current === launching) {
            if (gen.retiring) this.current = undefined;
            else this.currentGen = gen;
          }
        },
        () => {
          if (this.current === launching) this.current = undefined;
        },
      );
    }
    return this.current;
  }

  private async launch(): Promise<Generation> {
    const server = await chromium.launchServer({
      headless: true,
      chromiumSandbox: this.sandbox,
      args: [...CHROME_FLAGS],
      proxy: { server: DEAD_PROXY },
      host: '127.0.0.1',
    });
    let browser: Browser;
    try {
      browser = await chromium.connect(server.wsEndpoint());
    } catch (error) {
      await server.kill();
      throw error;
    }
    this.launches++;
    const pid = server.process().pid;

    // The stock User-Agent, read from an empty page (no network needed).
    const probe = await browser.newContext();
    let userAgent: string;
    try {
      const page = await probe.newPage();
      userAgent = await page.evaluate(() => navigator.userAgent);
    } finally {
      await probe.close();
    }

    const gen: Generation = {
      id: this.nextId++,
      server,
      browser,
      pid,
      profileDir: pid !== undefined ? userDataDirOf(pid) : null,
      userAgent,
      scans: 0,
      active: new Set(),
      retiring: false,
      dead: false,
      rssBytes: 0,
      memoryKills: 0,
    };
    browser.on('disconnected', () => {
      this.retire(gen, true);
      if (gen.active.size === 0) void this.kill(gen);
    });
    this.generations.add(gen);
    if (gen.profileDir !== null) this.launchedProfiles.add(gen.profileDir);
    this.options.log?.info?.({ generation: gen.id, pid }, 'browser launched');
    return gen;
  }

  /**
   * Memory guard, found by the M8 load test. Two scans share one browser and one container
   * memory limit (3 GB in production). A page that allocates in a loop took all of it before
   * its tab died, squeezing the other scan and the worker itself, and Chrome does not hold a
   * page to V8's heap flag. So four times a second, a renderer above the limit is killed: its
   * page crashes, its scan fails with budget_exceeded, and every other page goes on.
   */
  private async guardRenderers(): Promise<void> {
    if (!HAS_PROC || this.guarding) return;
    this.guarding = true;
    try {
      const all = listProcesses();
      for (const gen of this.generations) {
        if (gen.pid === undefined || gen.dead) continue;
        const tree = new Set(processTree(gen.pid, all));
        for (const p of all) {
          if (!tree.has(p.pid) || !p.cmdline.includes('--type=renderer')) continue;
          const rss = await rssOf([p.pid]);
          if (rss <= this.rendererLimit) continue;
          killPids([p.pid]);
          gen.memoryKills++;
          this.options.log?.warn(
            { generation: gen.id, rendererPid: p.pid, rssBytes: rss },
            'renderer over the memory limit, killed',
          );
        }
      }
    } finally {
      this.guarding = false;
    }
  }

  private async sampleRss(): Promise<void> {
    for (const gen of this.generations) {
      if (gen.pid === undefined || gen.dead) continue;
      gen.rssBytes = await rssOf(processTree(gen.pid));
    }
  }

  /**
   * Watchdog. Looks for contexts no scan owns (seen twice in a row, so a context that is being
   * opened right now is not mistaken for one) and, on Linux, leftover processes of browsers this
   * pool launched earlier. Each is closed or killed and counted.
   */
  async sweep(): Promise<number> {
    let found = 0;
    const nextSuspects = new Set<BrowserContext>();
    for (const gen of this.generations) {
      if (gen.dead) continue;
      for (const ctx of gen.browser.contexts()) {
        if (gen.active.has(ctx)) continue;
        if (this.suspects.has(ctx)) {
          found++;
          await ctx.close().catch(() => undefined);
        } else {
          nextSuspects.add(ctx);
        }
      }
    }
    this.suspects = nextSuspects;

    if (HAS_PROC) {
      // A stray is a process that carries the profile directory of a browser this pool
      // launched but that is no longer live (for example a child that escaped a kill). Only
      // our own launches are considered, so a sweep can never touch anyone else's Chrome.
      const live = new Set(
        [...this.generations].map((g) => g.profileDir).filter((d): d is string => d !== null),
      );
      const strays = listProcesses().filter((p) => {
        if (p.pid === process.pid) return false;
        for (const dir of this.launchedProfiles) {
          if (!live.has(dir) && p.cmdline.includes(`--user-data-dir=${dir}`)) return true;
        }
        return false;
      });
      killPids(strays.map((p) => p.pid));
      found += strays.length;
    }

    if (found > 0) {
      this.orphansFound += found;
      this.options.onOrphans?.(found);
      this.options.log?.warn({ found }, 'watchdog found orphans');
    }
    return found;
  }
}
