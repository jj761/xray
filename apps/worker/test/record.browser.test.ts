import { startOrigin, type Origin } from '@openhood/netguard/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrowserPool } from '../src/browser/pool.js';
import { recordPage, type RecordResult } from '../src/record.js';
import { SANDBOX, SUFFIX, scanContext } from './helpers.js';

// The recording pass against a local page whose content is known exactly.

const PAGE = `<!doctype html>
<html><head>
<title>Recorded page</title>
<meta name="generator" content="TestGen 1.2">
<meta property="og:title" content="Hello">
<link rel="stylesheet" href="/style.css">
<link rel="icon" href="/favicon.ico">
<script src="/app.js"></script>
<script>console.error('inline error'); setTimeout(() => { throw new Error('late failure'); }, 0);</script>
<script>
  // Things for the technology probe, some of them hostile.
  window.Lib = { version: '2.5.0', long: 'x'.repeat(500), count: 7, nested: { deep: true } };
  window.called = 0;
  window.Fn = function () { window.called++; return 'ran'; };
  Object.defineProperty(window, 'Trap', { get() { throw new Error('getter trap'); } });
  window.Prox = new Proxy({}, { has() { throw new Error('proxy trap'); } });
</script>
</head><body><h1>Hi</h1><div id="app-root"></div><img src="/img.png"></body></html>`;

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let origin: Origin;
let pool: BrowserPool;
let result: RecordResult;
let url: string;

beforeAll(async () => {
  origin = await startOrigin((req, res) => {
    switch (req.url) {
      case '/':
        res.writeHead(302, { location: '/page' });
        res.end();
        return;
      case '/page':
        res.writeHead(200, {
          'content-type': 'text/html',
          server: 'testserver',
          'set-cookie': ['sid=SECRET_VALUE; HttpOnly; Path=/', 'pref=dark; Max-Age=3600'],
        });
        res.end(PAGE);
        return;
      case '/style.css':
        res.writeHead(200, { 'content-type': 'text/css' });
        res.end('h1 { color: red } .never-used { color: blue } .also-unused { margin: 0 }');
        return;
      case '/app.js':
        res.writeHead(200, { 'content-type': 'text/javascript' });
        res.end('function used() { return 1 } function unused() { return 2 + 2 } used();');
        return;
      case '/img.png':
        res.writeHead(200, { 'content-type': 'image/png' });
        res.end(PNG);
        return;
      default:
        res.writeHead(404);
        res.end();
    }
  });
  url = `http://site.example:${origin.port}/`;
  pool = new BrowserPool({ sandbox: SANDBOX });
  result = await recordPage(url, {
    pool,
    ctx: scanContext(origin.port),
    userAgentSuffix: SUFFIX,
    budgetMs: 25_000,
    idleCapMs: 3000,
    probe: {
      paths: [
        'Lib.version',
        'Lib.long',
        'Lib.count',
        'Lib.nested',
        'Fn',
        'Fn.name',
        'Trap',
        'Trap.x',
        'Prox.a',
        'Missing',
        'Lib.missing.deep',
        // Read last: still 0 proves the probe did not call Fn.
        'called',
      ],
      selectors: ['#app-root', '.nothing', 'a[', 'h1'],
    },
  });
});

afterAll(async () => {
  await pool?.close();
  await origin?.close();
});

const ok = () => {
  if (!result.ok) throw new Error(`recording failed: ${result.reason} ${result.detail ?? ''}`);
  return result;
};

describe('recording pass', () => {
  it('follows the redirect and records the final page', () => {
    const { capture } = ok();
    expect(capture.finalUrl).toBe(`http://site.example:${origin.port}/page`);
    expect(capture.document).toMatchObject({ status: 200, url: capture.finalUrl });
    expect(capture.document.headers['server']).toBe('testserver');
  });

  it('records every request with status, type and the pinned remote address', () => {
    const { capture } = ok();
    const byPath = (p: string) => capture.requests.find((r) => r.url.endsWith(p));
    expect(byPath('/')?.status).toBe(302);
    expect(byPath('/page')).toMatchObject({ status: 200, resourceType: 'Document' });
    expect(byPath('/app.js')).toMatchObject({ status: 200, resourceType: 'Script' });
    expect(byPath('/style.css')).toMatchObject({ status: 200, resourceType: 'Stylesheet' });
    expect(byPath('/img.png')).toMatchObject({ status: 200, resourceType: 'Image' });
    for (const p of ['/page', '/app.js', '/img.png']) {
      expect(byPath(p)?.remoteIp).toBe('127.0.0.1');
      expect(byPath(p)?.transferBytes).toBeGreaterThan(0);
    }
  });

  it('sent the scanner identity in the User-Agent', () => {
    const ua = origin.requests.find((r) => r.url === '/page')?.headers['user-agent'];
    expect(ua).toMatch(
      /Chrome\/[\d.]+ .*OpenhoodScanner\/1\.0 \(\+https:\/\/openhood\.test\/scanner\)$/,
    );
  });

  it('never stores cookie values', () => {
    const { capture } = ok();
    expect(JSON.stringify(capture)).not.toContain('SECRET_VALUE');
    expect(capture.document.setCookieNames).toEqual(['sid', 'pref']);
    const sid = capture.cookies.find((c) => c.name === 'sid');
    expect(sid).toMatchObject({ httpOnly: true, path: '/' });
    expect(sid).not.toHaveProperty('value');
  });

  it('records console errors and uncaught page errors', () => {
    const { capture } = ok();
    expect(capture.console.errors.first).toContain('inline error');
    expect(capture.console.pageErrors.first.some((m) => m.includes('late failure'))).toBe(true);
  });

  it('reads DOM facts', () => {
    const { capture } = ok();
    expect(capture.dom.title).toBe('Recorded page');
    expect(capture.dom.meta).toEqual(
      expect.arrayContaining([
        { key: 'generator', content: 'TestGen 1.2' },
        { key: 'og:title', content: 'Hello' },
      ]),
    );
    expect(capture.dom.scriptSrcs).toEqual(['/app.js']);
    // The console script and the probe fixtures.
    expect(capture.dom.inlineScripts).toBe(2);
    expect(capture.dom.links.map((l) => l.rel)).toEqual(['stylesheet', 'icon']);
    expect(capture.document.textSnippet).toContain('<title>Recorded page</title>');
  });

  it('measures JS and CSS coverage with some bytes unused', () => {
    const { capture } = ok();
    const js = capture.coverage.js.find((c) => c.url.endsWith('/app.js'));
    const css = capture.coverage.css.find((c) => c.url.endsWith('/style.css'));
    expect(js && js.usedBytes > 0 && js.usedBytes < js.totalBytes).toBe(true);
    expect(css && css.usedBytes > 0 && css.usedBytes < css.totalBytes).toBe(true);
  });

  it('records load milestones in order', () => {
    const { milestones } = ok().capture;
    expect(milestones.domContentLoadedMs).not.toBeNull();
    expect(milestones.loadMs).not.toBeNull();
    expect(milestones.loadMs!).toBeGreaterThanOrEqual(milestones.domContentLoadedMs!);
    expect(milestones.networkIdleCapped).toBe(false);
  });

  it('takes desktop and phone screenshots as WebP under 600 KB', () => {
    const { screenshots } = ok();
    for (const shot of [screenshots.desktop, screenshots.phone]) {
      expect(shot).not.toBeNull();
      expect(shot!.subarray(0, 4).toString()).toBe('RIFF');
      expect(shot!.subarray(8, 12).toString()).toBe('WEBP');
      expect(shot!.length).toBeLessThanOrEqual(600 * 1024);
    }
    expect(screenshots.missingReason).toBeNull();
  });

  it('made the phone load with a phone User-Agent', () => {
    const uas = origin.requests
      .filter((r) => r.url === '/page')
      .map((r) => r.headers['user-agent']);
    expect(uas).toHaveLength(2);
    expect(uas.some((ua) => /Android.*Mobile.*OpenhoodScanner/.test(String(ua)))).toBe(true);
  });

  it('went through the egress proxy and blocked nothing on a clean page', () => {
    const { egress } = ok().capture;
    expect(egress.requests).toBeGreaterThan(0);
    expect(egress.blocked).toBe(0);
    expect(egress.blockedInBrowser).toBe(0);
  });

  it('runs the technology probe without calling page functions, even on a hostile page', async () => {
    const { probe } = ok().capture;
    expect(probe.globals).toEqual({
      'Lib.version': '2.5.0',
      'Lib.long': null,
      'Lib.count': 7,
      'Lib.nested': null,
      Fn: null,
      'Fn.name': '',
      called: 0,
    });
    expect(probe.selectors).toEqual({
      '#app-root': true,
      '.nothing': false,
      'a[': false,
      h1: true,
    });
  });

  it('closed every context', () => {
    expect(pool.stats().activeContexts).toBe(0);
  });
});
