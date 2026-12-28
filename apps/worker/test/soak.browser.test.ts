import { mkdir, writeFile } from 'node:fs/promises';
import { startOrigin, type Origin } from '@openhood/netguard/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrowserPool } from '../src/browser/pool.js';
import { HAS_PROC, processTree, processesWith, rssOf } from '../src/browser/processes.js';
import { recordPage } from '../src/record.js';
import { SANDBOX, SUFFIX, scanContext } from './helpers.js';

// Memory soak (PLAN.md section 10.2): 50 scans of a page with scripts, images and styles on one
// browser, measuring the Chrome process tree after each scan. It shows whether memory grows
// scan after scan (a leak the recycle limit would only hide) and that the browser is replaced
// at the limit. Run with: pnpm test:browser:soak (results/pool/<date>/).

const SCANS = 50;
let origin: Origin;

beforeAll(async () => {
  origin = await startOrigin((req, res) => {
    const path = req.url ?? '/';
    if (path.startsWith('/s/')) {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      // Some work and some memory per script, released when the page goes away.
      res.end(
        `window.__k = (window.__k || []); window.__k.push(new Array(20000).fill('${path}'));`,
      );
      return;
    }
    if (path.startsWith('/c/')) {
      res.writeHead(200, { 'content-type': 'text/css' });
      res.end(`.x${path.length} { color: red }`.repeat(200));
      return;
    }
    if (path.startsWith('/i/')) {
      res.writeHead(200, { 'content-type': 'image/svg+xml' });
      res.end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="teal"/></svg>',
      );
      return;
    }
    const n = Number(new URL(path, 'http://x').searchParams.get('n') ?? 0);
    const items = Array.from({ length: 20 }, (_, i) => i);
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><html><head><title>soak ${n}</title>
      ${items.map((i) => `<link rel="stylesheet" href="/c/${n}-${i}.css">`).join('')}
      ${items.map((i) => `<script src="/s/${n}-${i}.js"></script>`).join('')}
      </head><body>${items.map((i) => `<img src="/i/${n}-${i}.svg"><p>${'text '.repeat(200)}</p>`).join('')}</body></html>`);
  });
});

afterAll(async () => {
  await origin?.close();
});

describe.runIf(process.env.OPENHOOD_SOAK === '1' && HAS_PROC)('pool memory soak', () => {
  it(
    `runs ${SCANS} scans on one browser and records the process tree memory`,
    { timeout: 15 * 60_000 },
    async () => {
      const pool = new BrowserPool({ sandbox: SANDBOX, maxScansPerBrowser: SCANS });
      const rows: {
        scan: number;
        ok: boolean;
        ms: number;
        treeRssMb: number;
        processes: number;
      }[] = [];
      const firstPid = await pool.browserPid();
      try {
        for (let i = 1; i <= SCANS; i++) {
          const started = Date.now();
          const result = await recordPage(`http://site.example:${origin.port}/?n=${i}`, {
            pool,
            ctx: scanContext(origin.port),
            userAgentSuffix: SUFFIX,
            budgetMs: 25_000,
            idleCapMs: 3000,
          });
          const ms = Date.now() - started;
          // Measured on the first browser even after it is retired at the last scan.
          const tree = processTree(firstPid!);
          rows.push({
            scan: i,
            ok: result.ok,
            ms,
            treeRssMb: Math.round((await rssOf(tree)) / 1e5) / 10,
            processes: tree.length,
          });
          expect(result.ok).toBe(true);
        }
        expect(pool.stats().launches).toBe(1);
        // The scan limit retired the first browser: none of its processes are left.
        await expect.poll(() => processTree(firstPid!).length, { timeout: 10_000 }).toBe(0);
      } finally {
        const dirs = pool.profileDirs();
        await pool.close();
        expect(dirs.flatMap((d) => processesWith(d))).toEqual([]);

        const measured = rows.filter((r) => r.processes > 0);
        const first10 = measured.slice(0, 10).map((r) => r.treeRssMb);
        const last10 = measured.slice(-10).map((r) => r.treeRssMb);
        const avg = (xs: number[]) =>
          Math.round((xs.reduce((a, b) => a + b, 0) / Math.max(xs.length, 1)) * 10) / 10;
        const summary = {
          scans: rows.length,
          failures: rows.filter((r) => !r.ok).length,
          peakTreeRssMb: Math.max(...measured.map((r) => r.treeRssMb)),
          avgTreeRssMbFirst10: avg(first10),
          avgTreeRssMbLast10: avg(last10),
          medianScanMs: rows.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(rows.length / 2)],
          recycleLimit: SCANS,
        };
        const dir = `results/pool/${new Date().toISOString().slice(0, 10)}`;
        await mkdir(dir, { recursive: true });
        await writeFile(`${dir}/soak.json`, JSON.stringify({ summary, rows }, null, 2) + '\n');
        await writeFile(
          `${dir}/soak.csv`,
          [
            'scan,ok,ms,tree_rss_mb,processes',
            ...rows.map((r) => `${r.scan},${r.ok},${r.ms},${r.treeRssMb},${r.processes}`),
          ].join('\n') + '\n',
        );
        console.log('soak summary', summary);
      }
    },
  );
});
