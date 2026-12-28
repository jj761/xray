// Tests for the per-scan egress proxy that Chrome and Lighthouse are pointed at.
import { request as httpRequest } from 'node:http';
import { connect, type Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEgressProxy,
  createNetContext,
  DEFAULT_BUDGETS,
  type EgressBudgets,
  type EgressProxy,
  type NetContext,
} from '../src/index.js';
import { FakeResolver, startOrigin, type Origin } from '../src/testing/index.js';

let origin: Origin;
let canary: Origin; // an "internal service" that must never be reached
let ctx: NetContext;
let proxy: EgressProxy;

async function startProxy(budgets: EgressBudgets = DEFAULT_BUDGETS) {
  ctx = createNetContext({
    resolver: new FakeResolver({
      'site.example': ['127.0.0.1'],
      'meta.example': ['169.254.169.254'],
      'mixed.example': ['93.184.216.34', '10.0.0.5'],
    }),
    testAllow: { address: '127.0.0.1', port: origin.port },
    env: { NODE_ENV: 'test' },
  });
  proxy = await createEgressProxy(ctx, budgets);
}

beforeEach(async () => {
  origin = await startOrigin();
  canary = await startOrigin();
});

afterEach(async () => {
  await proxy?.close();
  await ctx?.close();
  await origin.close();
  await canary.close();
});

/** Sends a plain HTTP request through the proxy, the way Chrome does (absolute URL). */
function viaProxy(url: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; blocked: string | undefined; body: string }>(
    (resolve, reject) => {
      const u = new URL(url);
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: proxy.port,
          method: 'GET',
          path: url,
          headers: { host: u.host, ...headers },
          agent: false,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              blocked: res.headers['x-openhood-blocked'] as string | undefined,
              body: Buffer.concat(chunks).toString(),
            }),
          );
        },
      );
      req.on('error', reject);
      req.end();
    },
  );
}

/** Opens a CONNECT tunnel and returns the proxy's status line and the live socket. */
function connectVia(target: string) {
  return new Promise<{ status: number; blocked: string | undefined; socket: Socket }>(
    (resolve, reject) => {
      const socket = connect(proxy.port, '127.0.0.1');
      socket.once('error', reject);
      let buf = '';
      socket.on('data', function onData(chunk) {
        buf += chunk.toString();
        if (!buf.includes('\r\n\r\n')) return;
        socket.off('data', onData);
        const status = Number(/^HTTP\/1\.1 (\d+)/.exec(buf)?.[1] ?? 0);
        resolve({ status, blocked: /x-openhood-blocked: (\S+)/i.exec(buf)?.[1], socket });
      });
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
    },
  );
}

describe('egress proxy: allowed traffic', () => {
  it('forwards a plain HTTP request, keeps the original Host and logs the pinned address', async () => {
    await startProxy();
    const r = await viaProxy(`http://site.example:${origin.port}/page`, {
      'proxy-authorization': 'secret',
    });
    expect(r).toMatchObject({ status: 200, body: 'ok' });
    expect(origin.requests[0]?.headers.host).toBe(`site.example:${origin.port}`);
    expect(origin.requests[0]?.headers['proxy-authorization']).toBeUndefined();
    expect(proxy.decisions).toEqual([
      expect.objectContaining({
        kind: 'http',
        host: 'site.example',
        ip: '127.0.0.1',
        allowed: true,
      }),
    ]);
  });

  it('relays bytes through a CONNECT tunnel', async () => {
    await startProxy();
    const t = await connectVia(`site.example:${origin.port}`);
    expect(t.status).toBe(200);
    const reply = await new Promise<string>((resolve) => {
      t.socket.once('data', (d) => resolve(d.toString()));
      t.socket.write(`GET /tunnel HTTP/1.1\r\nHost: site.example\r\nConnection: close\r\n\r\n`);
    });
    expect(reply).toContain('200 OK');
    expect(origin.requests[0]?.url).toBe('/tunnel');
    t.socket.destroy();
  });

  // The proxy has no authentication, so it must not answer on any non-loopback address of
  // this machine. Skipped on a machine with no such address.
  const externalIp = Object.values(networkInterfaces())
    .flat()
    .find((i) => i?.family === 'IPv4' && !i.internal)?.address;

  it.skipIf(externalIp === undefined)('listens on loopback only', async () => {
    await startProxy();
    expect(proxy.url).toBe(`http://127.0.0.1:${proxy.port}`);
    const refused = await new Promise<boolean>((resolve) => {
      const s = connect({ port: proxy.port, host: externalIp as string });
      s.once('error', () => resolve(true));
      s.once('connect', () => {
        s.destroy();
        resolve(false);
      });
    });
    expect(refused).toBe(true);
  });
});

describe('egress proxy: hostile traffic is blocked', () => {
  beforeEach(async () => {
    await startProxy();
  });

  it('blocks HTTP to the metadata address, a loopback internal port and a private name', async () => {
    const meta = await viaProxy('http://169.254.169.254/latest/meta-data/');
    expect(meta).toMatchObject({ status: 403, blocked: 'blocked_address' });
    const internal = await viaProxy(`http://127.0.0.1:${canary.port}/`);
    expect(internal.status).toBe(403);
    const named = await viaProxy('http://meta.example/');
    expect(named).toMatchObject({ status: 403, blocked: 'blocked_address' });
    expect(canary.connections).toBe(0);
  });

  it('blocks HTTP to a name with one public and one private address', async () => {
    const r = await viaProxy('http://mixed.example/');
    expect(r).toMatchObject({ status: 403, blocked: 'blocked_address' });
  });

  it('blocks a non-http absolute URL', async () => {
    const r = await viaProxy('https://site.example/');
    expect(r).toMatchObject({ status: 403, blocked: 'bad_scheme' });
  });

  it.each([
    ['169.254.169.254:80', 'blocked_address'],
    ['127.0.0.1:443', 'blocked_address'],
    ['[::1]:443', 'blocked_address'],
    ['[::ffff:169.254.169.254]:443', 'blocked_address'],
    ['meta.example:443', 'blocked_address'],
    ['localhost:443', 'bad_hostname'],
    ['foo.localhost:443', 'bad_hostname'],
    ['site.example:6379', 'bad_port'],
    ['site.example:22', 'bad_port'],
  ])('refuses a CONNECT tunnel to %s', async (target, reason) => {
    const t = await connectVia(target);
    expect(t.status).toBe(403);
    expect(t.blocked).toBe(reason);
    t.socket.destroy();
    expect(canary.connections).toBe(0);
  });

  it('answers 400 for a CONNECT target without a port', async () => {
    const t = await connectVia('site.example');
    expect(t.status).toBe(400);
    t.socket.destroy();
  });

  it('records every blocked attempt in the decision log', async () => {
    await viaProxy('http://169.254.169.254/');
    const t = await connectVia('localhost:443');
    t.socket.destroy();
    expect(proxy.decisions.filter((d) => !d.allowed).map((d) => d.reason)).toEqual([
      'blocked_address',
      'bad_hostname',
    ]);
    expect(proxy.stats().blocked).toBe(2);
  });
});

describe('egress proxy: budgets', () => {
  it('stops at 500 requests when a page asks for 600', async () => {
    await startProxy();
    const results: number[] = [];
    // Sequential so the order is deterministic.
    for (let i = 0; i < 600; i++) {
      results.push((await viaProxy(`http://site.example:${origin.port}/r/${i}`)).status);
    }
    expect(results.filter((s) => s === 200)).toHaveLength(500);
    expect(results.filter((s) => s === 403)).toHaveLength(100);
    expect(origin.requests).toHaveLength(500);
    const last = proxy.decisions.at(-1);
    expect(last).toMatchObject({ allowed: false, reason: 'budget_requests' });
  }, 30_000);

  it('refuses everything after the byte budget is spent', async () => {
    await startProxy({ ...DEFAULT_BUDGETS, maxBytes: 2000 });
    origin.setHandler((_req, res) => {
      res.writeHead(200);
      res.end('x'.repeat(1500));
    });
    const url = `http://site.example:${origin.port}/`;
    // Only response bytes are counted here (1500 each). The first request fits in the budget;
    // the second pushes it over, and the proxy cuts that connection mid-response.
    expect((await viaProxy(url)).status).toBe(200);
    await viaProxy(url).catch(() => undefined);
    const after = await viaProxy(url);
    expect(after).toMatchObject({ status: 403, blocked: 'budget_bytes' });
    expect(proxy.stats().budgetExhausted).toBe(true);
  });

  it('limits simultaneous connections to one host and frees the slot on close', async () => {
    await startProxy({ ...DEFAULT_BUDGETS, maxPerHost: 2 });
    const target = `site.example:${origin.port}`;
    const a = await connectVia(target);
    const b = await connectVia(target);
    const c = await connectVia(target);
    expect([a.status, b.status, c.status]).toEqual([200, 200, 403]);
    expect(c.blocked).toBe('budget_host');
    a.socket.destroy();
    await vi.waitFor(async () => {
      const d = await connectVia(target);
      expect(d.status).toBe(200);
      d.socket.destroy();
    });
    b.socket.destroy();
    c.socket.destroy();
  });
});

describe('egress proxy: cleanup', () => {
  it('leaves no open sockets after 100 tunnels are aborted by the client', async () => {
    await startProxy({ ...DEFAULT_BUDGETS, maxPerHost: 1000 });
    const target = `site.example:${origin.port}`;
    const tunnels = await Promise.all(Array.from({ length: 100 }, () => connectVia(target)));
    expect(tunnels.every((t) => t.status === 200)).toBe(true);
    expect(proxy.stats().openSockets).toBeGreaterThan(100);
    for (const t of tunnels) t.socket.destroy();
    await vi.waitFor(() => {
      expect(proxy.stats().openSockets).toBe(0);
      expect(origin.open).toBe(0);
    });
  });

  it('closes upstream sockets when the proxy is closed', async () => {
    await startProxy();
    const t = await connectVia(`site.example:${origin.port}`);
    expect(origin.open).toBe(1);
    await proxy.close();
    await vi.waitFor(() => expect(origin.open).toBe(0));
    t.socket.destroy();
  });

  it('survives a client that hangs up before the tunnel is established', async () => {
    await startProxy();
    const s = connect(proxy.port, '127.0.0.1');
    s.write(`CONNECT site.example:${origin.port} HTTP/1.1\r\nHost: x\r\n\r\n`);
    s.destroy();
    await vi.waitFor(() => expect(proxy.stats().openSockets).toBe(0));
    // The proxy is still serving.
    expect((await viaProxy(`http://site.example:${origin.port}/`)).status).toBe(200);
  });
});

describe('egress proxy: request handling', () => {
  it('answers 502 when the upstream refuses the connection, for HTTP and for CONNECT', async () => {
    const dead = await startOrigin();
    const port = dead.port;
    await dead.close();
    ctx = createNetContext({
      resolver: new FakeResolver({ 'site.example': ['127.0.0.1'] }),
      testAllow: { address: '127.0.0.1', port },
      env: { NODE_ENV: 'test' },
    });
    proxy = await createEgressProxy(ctx);
    expect((await viaProxy(`http://site.example:${port}/`)).status).toBe(502);
    expect((await connectVia(`site.example:${port}`)).status).toBe(502);
    await vi.waitFor(() => expect(proxy.stats().openSockets).toBe(0));
  });

  it('forwards a request body to the upstream', async () => {
    await startProxy();
    const seen: string[] = [];
    origin.setHandler((req, res) => {
      req.on('data', (c: Buffer) => seen.push(c.toString()));
      req.on('end', () => res.end('done'));
    });
    const status = await new Promise<number>((resolve, reject) => {
      const url = `http://site.example:${origin.port}/submit`;
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: proxy.port,
          method: 'POST',
          path: url,
          headers: { host: new URL(url).host },
          agent: false,
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('error', reject);
      req.end('payload');
    });
    expect(status).toBe(200);
    expect(seen.join('')).toBe('payload');
  });

  it('blocks a denylisted host', async () => {
    ctx = createNetContext({
      resolver: new FakeResolver({ 'www.blocked.example': ['93.184.216.34'] }),
      denylist: new Set(['blocked.example']),
      env: { NODE_ENV: 'test' },
    });
    proxy = await createEgressProxy(ctx);
    const r = await viaProxy('http://www.blocked.example/');
    expect(r).toMatchObject({ status: 403, blocked: 'denylisted' });
  });

  it('answers 400 for a request that is not an absolute URL', async () => {
    await startProxy();
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        { host: '127.0.0.1', port: proxy.port, method: 'GET', path: '/relative', agent: false },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(400);
  });
});
