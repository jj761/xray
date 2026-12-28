import { readFileSync } from 'node:fs';
import { createServer as createHttpsServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createNetContext, guardedFetch, tlsInfo, type NetContext } from '../src/index.js';
import { FakeResolver, startOrigin, type Origin } from '../src/testing/index.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

describe('guardedFetch over HTTP', () => {
  let origin: Origin;
  let ctx: NetContext;

  beforeEach(async () => {
    origin = await startOrigin();
    ctx = createNetContext({
      resolver: new FakeResolver({ 'site.example': ['127.0.0.1'] }),
      testAllow: { address: '127.0.0.1', port: origin.port },
      env: { NODE_ENV: 'test' },
    });
  });

  afterEach(async () => {
    await ctx.close();
    await origin.close();
  });

  const url = (path = '/') => `http://site.example:${origin.port}${path}`;

  it('sends the original Host header, the scanner User-Agent and no compression request', async () => {
    const r = await guardedFetch(url(), ctx);
    expect(r.ok).toBe(true);
    const seen = origin.requests[0]?.headers;
    expect(seen?.host).toBe(`site.example:${origin.port}`);
    expect(seen?.['user-agent']).toBe('OpenhoodScanner/1.0');
    expect(seen?.['accept-encoding']).toBe('identity');
  });

  it('cuts the body at the cap and says so', async () => {
    origin.setHandler((_req, res) => {
      res.writeHead(200);
      res.end('x'.repeat(10_000));
    });
    const r = await guardedFetch(url(), ctx, { maxBodyBytes: 100 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.body.length).toBe(100);
      expect(r.value.truncated).toBe(true);
    }
  });

  it('does not mark a body that fits as truncated', async () => {
    origin.setHandler((_req, res) => {
      res.writeHead(200);
      res.end('x'.repeat(100));
    });
    const r = await guardedFetch(url(), ctx, { maxBodyBytes: 100 });
    expect(r.ok && r.value.truncated).toBe(false);
    expect(r.ok && r.value.body.length).toBe(100);
  });

  it('gives up on a server that never answers', async () => {
    origin.setHandler(() => {
      // never respond
    });
    const started = Date.now();
    const r = await guardedFetch(url(), ctx, { timeoutMs: 300 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.reason).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('supports HEAD without reading a body', async () => {
    const r = await guardedFetch(url(), ctx, { method: 'HEAD' });
    expect(r.ok && r.value.body.length).toBe(0);
    expect(origin.requests[0]?.method).toBe('HEAD');
  });

  it('sends a POST body and returns a redirect instead of following it', async () => {
    let received = '';
    origin.setHandler((req, res) => {
      req.on('data', (c: Buffer) => (received += c.toString()));
      req.on('end', () => {
        res.writeHead(307, { location: '/elsewhere' });
        res.end();
      });
    });
    const r = await guardedFetch(url('/api'), ctx, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"origin":"https://a.example"}',
    });
    expect(r.ok && r.value.status).toBe(307);
    expect(received).toBe('{"origin":"https://a.example"}');
    expect(origin.requests.map((q) => `${q.method} ${q.url}`)).toEqual(['POST /api']);
  });

  it('reports a refused connection as connect_error', async () => {
    const closed = await startOrigin();
    const port = closed.port;
    await closed.close();
    const c = createNetContext({
      resolver: new FakeResolver({ 'site.example': ['127.0.0.1'] }),
      testAllow: { address: '127.0.0.1', port },
      env: { NODE_ENV: 'test' },
    });
    const r = await guardedFetch(`http://site.example:${port}/`, c);
    await c.close();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.reason).toBe('connect_error');
  });
});

describe('guardedFetch and tlsInfo over TLS', () => {
  let server: Server;
  let port: number;
  let ctx: NetContext;
  const sniNames: string[] = [];

  beforeEach(async () => {
    sniNames.length = 0;
    server = createHttpsServer(
      {
        key: fixture('test-key.pem'),
        cert: fixture('test-cert.pem'),
        // Runs during the ClientHello, so it records the SNI name even if the client hangs up early.
        SNICallback: (name, cb) => {
          sniNames.push(name);
          cb(null, undefined);
        },
      },
      (_req, res) => {
        res.writeHead(200);
        res.end('secure');
      },
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
    ctx = createNetContext({
      resolver: new FakeResolver({
        'secure.example': ['127.0.0.1'],
        'other.example': ['127.0.0.1'],
      }),
      testAllow: { address: '127.0.0.1', port },
      env: { NODE_ENV: 'test' },
    });
  });

  afterEach(async () => {
    await ctx.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('refuses a certificate that does not verify (verification is on)', async () => {
    const r = await guardedFetch(`https://secure.example:${port}/`, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.reason).toBe('tls_error');
  });

  it('reports the certificate details and that the chain does not verify', async () => {
    const r = await tlsInfo('secure.example', port, ctx);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.ip).toBe('127.0.0.1');
      expect(r.value.protocol).toBe('TLSv1.3');
      expect(r.value.subject).toBe('secure.example');
      expect(r.value.altNames).toEqual(['secure.example']);
      expect(r.value.hostnameMatches).toBe(true);
      expect(r.value.chainVerified).toBe(false);
      expect(r.value.chainError).toMatch(/self.signed/i);
      expect(r.value.daysToExpiry).toBeGreaterThan(36_000);
    }
  });

  it('computes days to expiry from the supplied clock', async () => {
    // The fixture certificate lasts 100 years from creation, so 2130 is after it expired.
    const farFuture = Date.parse('2130-01-01T00:00:00Z');
    const r = await tlsInfo('secure.example', port, ctx, farFuture);
    expect(r.ok && r.value.daysToExpiry).toBeLessThan(0);
  });

  it('reports a hostname mismatch when the name asked for is not on the certificate', async () => {
    const r = await tlsInfo('other.example', port, ctx);
    expect(r.ok && r.value.hostnameMatches).toBe(false);
  });

  it('sends the original hostname as SNI even though it connects to the pinned address', async () => {
    await tlsInfo('secure.example', port, ctx);
    expect(sniNames).toContain('secure.example');
  });

  it('blocks tlsInfo for a name that resolves to a private address', async () => {
    const blocked = createNetContext({
      resolver: new FakeResolver({ 'meta.example': ['169.254.169.254'] }),
    });
    const r = await tlsInfo('meta.example', 443, blocked);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.reason).toBe('blocked_address');
  });
});
