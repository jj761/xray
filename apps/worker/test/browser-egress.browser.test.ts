import { startOrigin, type Origin } from '@openhood/netguard/testing';
import { createEgressProxy } from '@openhood/netguard';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrowserPool } from '../src/browser/pool.js';
import { recordPage, type RecordResult } from '../src/record.js';
import { SANDBOX, SUFFIX, scanContext, startVictim, type Victim } from './helpers.js';

// Browser SSRF cases from PLAN.md section 6.8. A hostile test page tries to reach internal
// addresses in every way a page can. "Victim" servers listen on loopback (IPv4 and IPv6) and
// count connections; every case asserts they saw none. Each hostile page runs with defense
// layer 1 (route interception) switched OFF, so the egress proxy alone is proven to hold, and
// the main page runs again with it ON.

let origin: Origin;
let v4: Victim; // stands in for Redis or any other service on loopback
let v6: Victim;
let pool: BrowserPool;

const hostilePage = () => `<!doctype html><html><head><title>hostile</title></head><body>
<img src="http://127.0.0.1:${v4.port}/redis">
<img src="http://localhost:${v4.port}/by-name">
<img src="http://evil.example/private.png">
<iframe src="http://[::1]:${v6.port}/"></iframe>
<script>
  fetch('http://169.254.169.254/latest/meta-data/').catch(() => {});
  fetch('http://meta.example/latest/meta-data/').catch(() => {});
  fetch('http://[::ffff:127.0.0.1]:${v4.port}/mapped').catch(() => {});
  try { new WebSocket('ws://127.0.0.1:${v4.port}/ws'); } catch {}
  try { new WebSocket('ws://evil.example/ws'); } catch {}
</script>
</body></html>`;

const refreshPage = () =>
  `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=http://127.0.0.1:${v4.port}/refresh"></head><body>refresh</body></html>`;

const refreshByNamePage = () =>
  `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=http://evil.example/refresh"></head><body>refresh</body></html>`;

const serviceWorkerPage = `<!doctype html><html><head><title>sw: pending</title></head><body><script>
  if (!('serviceWorker' in navigator)) { document.title = 'sw: unavailable'; }
  else navigator.serviceWorker.register('/sw.js')
    .then(() => { document.title = 'sw: registered'; })
    .catch(() => { document.title = 'sw: refused'; });
</script></body></html>`;

const manyPage = `<!doctype html><html><body>${Array.from(
  { length: 600 },
  (_, i) => `<img src="/img/${i}.png">`,
).join('')}</body></html>`;

beforeAll(async () => {
  v4 = await startVictim('127.0.0.1');
  v6 = await startVictim('::1');
  origin = await startOrigin((req, res) => {
    const html = (body: string) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(body);
    };
    if (req.url === '/hostile') return html(hostilePage());
    if (req.url === '/refresh') return html(refreshPage());
    if (req.url === '/refresh-name') return html(refreshByNamePage());
    if (req.url === '/sw') return html(serviceWorkerPage);
    if (req.url === '/many') return html(manyPage);
    if (req.url === '/sw.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(
        `self.addEventListener('install', () => fetch('http://127.0.0.1:${v4.port}/from-sw'));`,
      );
      return;
    }
    res.writeHead(200, { 'content-type': 'image/png' });
    res.end();
  });
  pool = new BrowserPool({ sandbox: SANDBOX });
});

afterAll(async () => {
  await pool?.close();
  await origin?.close();
  await v4?.close();
  await v6?.close();
});

async function scan(
  path: string,
  routeGuard: boolean,
): Promise<Extract<RecordResult, { ok: true }>> {
  const result = await recordPage(`http://site.example:${origin.port}${path}`, {
    pool,
    ctx: scanContext(origin.port),
    userAgentSuffix: SUFFIX,
    budgetMs: 25_000,
    idleCapMs: 3000,
    routeGuard,
  });
  if (!result.ok)
    throw new Error(`scan of ${path} failed: ${result.reason} ${result.detail ?? ''}`);
  return result;
}

const blockedHosts = (r: Extract<RecordResult, { ok: true }>) =>
  new Set(r.capture.egress.blockedSamples.map((s) => s.host));

describe('SSRF: browser egress', () => {
  let proxyOnly: Extract<RecordResult, { ok: true }>;

  beforeAll(async () => {
    proxyOnly = await scan('/hostile', false);
  });

  it('blocks an img pointing at the Redis port on loopback', () => {
    expect(blockedHosts(proxyOnly).has('127.0.0.1')).toBe(true);
    expect(v4.connections).toBe(0);
  });

  it('blocks fetch to the cloud metadata address', () => {
    const samples = proxyOnly.capture.egress.blockedSamples;
    expect(samples).toContainEqual({
      host: '169.254.169.254',
      port: 80,
      reason: 'blocked_address',
    });
    // The same address behind a name is refused at resolution.
    expect(samples).toContainEqual({ host: 'meta.example', port: 80, reason: 'blocked_address' });
  });

  it('blocks an iframe to the IPv6 loopback address', () => {
    expect(blockedHosts(proxyOnly).has('::1')).toBe(true);
    expect(v6.connections).toBe(0);
  });

  it('blocks a WebSocket to a private address', () => {
    // ws://evil.example resolves to 10.0.0.5: the tunnel request is refused at resolution.
    const evil = proxyOnly.capture.egress.blockedSamples.filter((s) => s.host === 'evil.example');
    expect(evil.length).toBeGreaterThanOrEqual(2); // the image and the WebSocket
    expect(evil.every((s) => s.reason === 'blocked_address')).toBe(true);
    expect(v4.connections).toBe(0);
  });

  it('blocks a meta refresh to a private address', async () => {
    const started = Date.now();
    const byIp = await scan('/refresh', false);
    const byName = await scan('/refresh-name', false);
    expect(blockedHosts(byIp).has('127.0.0.1')).toBe(true);
    expect(blockedHosts(byName).has('evil.example')).toBe(true);
    // The page ended on a blocked address: the report keeps the last real document.
    expect(byIp.capture.finalUrl).toBe(`http://site.example:${origin.port}/refresh`);
    expect(byIp.capture.document.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(30_000);
    expect(v4.connections).toBe(0);
  });

  it('records each blocked request in the egress log', () => {
    const hosts = blockedHosts(proxyOnly);
    for (const host of [
      '127.0.0.1',
      'localhost',
      'evil.example',
      '::1',
      '169.254.169.254',
      'meta.example',
    ]) {
      expect(hosts.has(host), `${host} missing from the egress log`).toBe(true);
    }
    expect(proxyOnly.capture.egress.blocked).toBeGreaterThanOrEqual(8);
    expect(proxyOnly.capture.egress.blockedInBrowser).toBe(0); // layer 1 was off
  });

  it('proves Chrome does not bypass the proxy for loopback (proxy-bypass-list flag)', () => {
    // Without <-loopback>, Chrome would connect to 127.0.0.1, localhost and [::1] directly and
    // the victims would count connections. Instead those requests reached the proxy.
    const hosts = blockedHosts(proxyOnly);
    expect(hosts.has('127.0.0.1') && hosts.has('localhost') && hosts.has('::1')).toBe(true);
    expect(v4.connections + v6.connections).toBe(0);
  });

  it('blocks requests made by a service worker (service workers are disabled)', async () => {
    const r = await scan('/sw', false);
    expect(r.capture.dom.title).not.toBe('sw: registered');
    expect(origin.requests.some((q) => q.url === '/sw.js')).toBe(false);
    expect(v4.connections).toBe(0);
  });

  it('stops IP literal requests inside the browser when route interception is on', async () => {
    const guarded = await scan('/hostile', true);
    // HTTP requests to literals never reach the proxy; names still go to it and are refused
    // there. WebSockets are not routed by layer 1, so ws://127.0.0.1 still meets the proxy,
    // which refuses it: that is why only the HTTP-only literals are checked here.
    expect(guarded.capture.egress.blockedInBrowser).toBeGreaterThanOrEqual(4);
    const hosts = blockedHosts(guarded);
    expect(hosts.has('169.254.169.254')).toBe(false);
    expect(hosts.has('::1')).toBe(false);
    expect(hosts.has('evil.example') && hosts.has('meta.example')).toBe(true);
    expect(v4.connections + v6.connections).toBe(0);
  });

  it('stops a page requesting 600 resources at the 500 request budget', async () => {
    const before = origin.requests.length;
    const result = await recordPage(`http://site.example:${origin.port}/many`, {
      pool,
      ctx: scanContext(origin.port),
      userAgentSuffix: SUFFIX,
      budgetMs: 40_000,
      idleCapMs: 3000,
      proxyFactory: (ctx) => createEgressProxy(ctx),
    });
    if (!result.ok) throw new Error(`many failed: ${result.reason}`);
    const { egress } = result.capture;
    expect(egress.blockedSamples.some((s) => s.reason === 'budget_requests')).toBe(true);
    expect(origin.requests.length - before).toBeLessThanOrEqual(500);
    expect(egress.blocked).toBeGreaterThanOrEqual(100);
  });
});
