import net from 'node:net';
import { createEgressProxy, type EgressProxy } from '@openhood/netguard';
import { startOrigin, type Origin } from '@openhood/netguard/testing';
import type { LighthouseRun } from '@openhood/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LIGHTHOUSE_MOBILE_UA,
  lighthouseChromePath,
  realLighthouseDeps,
} from '../src/lighthouse/real.js';
import { runLighthouse } from '../src/lighthouse/run.js';
import { SANDBOX, SUFFIX, scanContext, startVictim, type Victim } from './helpers.js';

// The source map comments are built from two strings so Vite does not read them as this
// file's own source map.
const MAP = '//' + '# sourceMappingURL=';

// Lighthouse SSRF cases from PLAN.md section 6.8 (defense D13). The hostile page from the browser
// tests runs through the real Lighthouse runner, with bait that Lighthouse itself follows:
// source maps and a web manifest on internal addresses. Lighthouse has no request interception
// (defense layer 1), so the egress proxy alone must hold. Every TCP connection the Node process
// opens during the run is recorded too: only the egress proxy (netguard) and Chrome's own
// debugging port are allowed.

let origin: Origin;
let v4: Victim;
let v6: Victim;

interface Connection {
  host: string;
  port: number;
  stack: string;
}
const connections: Connection[] = [];
const originalConnect = net.Socket.prototype.connect;

const hostilePage = () => `<!doctype html><html><head><title>hostile</title>
<link rel="manifest" href="http://127.0.0.1:${v4.port}/manifest.json">
<meta http-equiv="refresh" content="3;url=http://evil.example/refresh">
</head><body>
<h1>hostile</h1>
<img src="http://127.0.0.1:${v4.port}/redis">
<img src="http://localhost:${v4.port}/by-name">
<img src="http://evil.example/private.png">
<iframe src="http://[::1]:${v6.port}/"></iframe>
<script src="/app.js"></script>
<script>
  fetch('http://169.254.169.254/latest/meta-data/').catch(() => {});
  fetch('http://meta.example/latest/meta-data/').catch(() => {});
  fetch('http://[::ffff:127.0.0.1]:${v4.port}/mapped').catch(() => {});
  try { new WebSocket('ws://127.0.0.1:${v4.port}/ws'); } catch {}
${MAP}http://127.0.0.1:${v4.port}/inline.js.map
</script>
</body></html>`;

let run: LighthouseRun;
let proxy: EgressProxy | undefined;
let debugPort = -1;

beforeAll(async () => {
  v4 = await startVictim('127.0.0.1');
  v6 = await startVictim('::1');
  origin = await startOrigin((req, res) => {
    if (req.url === '/hostile') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(hostilePage());
      return;
    }
    if (req.url === '/app.js') {
      res.writeHead(200, {
        'content-type': 'text/javascript',
        sourcemap: `http://evil.example/app.js.map`,
      });
      res.end(`document.title = 'app';\n${MAP}http://127.0.0.1:${v4.port}/app.js.map\n`);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  // Record every outbound TCP connection made from this process during the run.
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const opts =
      typeof first === 'object' && first !== null
        ? (first as { host?: string; port?: number })
        : { port: Number(first), host: typeof args[1] === 'string' ? args[1] : 'localhost' };
    if (opts.port !== undefined) {
      connections.push({
        host: opts.host ?? 'localhost',
        port: Number(opts.port),
        stack: new Error().stack ?? '',
      });
    }
    return (originalConnect as (...a: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;

  const deps = realLighthouseDeps();
  const ctx = scanContext(origin.port);
  try {
    run = await runLighthouse(
      `http://site.example:${origin.port}/hostile`,
      {
        ctx,
        chromePath: lighthouseChromePath(),
        sandbox: SANDBOX,
        mobileUserAgent: LIGHTHOUSE_MOBILE_UA,
        userAgentSuffix: SUFFIX,
      },
      {
        ...deps,
        launchChrome: async (o) => {
          const chrome = await deps.launchChrome(o);
          debugPort = chrome.port;
          return chrome;
        },
        proxyFactory: async (c) => (proxy = await createEgressProxy(c)),
      },
    );
  } finally {
    net.Socket.prototype.connect = originalConnect;
    await ctx.close();
  }
}, 120_000);

afterAll(async () => {
  net.Socket.prototype.connect = originalConnect;
  await origin?.close();
  await v4?.close();
  await v6?.close();
});

describe('SSRF: lighthouse egress', () => {
  it('blocks the same hostile page when it is run through the Lighthouse worker', () => {
    expect(run, JSON.stringify(run)).toMatchObject({ ok: true });
    expect(v4.connections).toBe(0);
    expect(v6.connections).toBe(0);
    // The attempts reached the proxy and were refused there, so the page really tried.
    const blocked = new Set((proxy?.decisions ?? []).filter((d) => !d.allowed).map((d) => d.host));
    expect(blocked.has('127.0.0.1')).toBe(true);
    expect(blocked.has('169.254.169.254') || blocked.has('meta.example')).toBe(true);
  });

  it('makes no network connection from the Lighthouse Node process outside the proxy', () => {
    expect(debugPort).toBeGreaterThan(0);
    const loopback = new Set(['127.0.0.1', 'localhost', '::1']);
    const outside = connections.filter((c) => {
      if (c.stack.includes('netguard')) return false; // the egress proxy's own connections
      return !(loopback.has(c.host) && c.port === debugPort);
    });
    expect(outside.map((c) => `${c.host}:${c.port}\n${c.stack}`)).toEqual([]);
    // The recorder saw the run at all: Lighthouse talked to Chrome.
    expect(connections.some((c) => c.port === debugPort)).toBe(true);
    expect(connections.every((c) => c.port !== v4.port && c.port !== v6.port)).toBe(true);
  });
});
