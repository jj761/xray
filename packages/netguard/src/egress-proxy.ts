import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { connect as netConnect, isIP, type Socket } from 'node:net';
import type { NetContext } from './context.js';
import { checkHostname, isAllowedPort } from './parse-url.js';
import { resolvePinned, type Pinned } from './pin.js';

// The per-scan egress proxy (PLAN.md section 6.5).
//
// Chrome resolves names and follows redirects itself, so it cannot use the Node connector.
// Instead Chrome is pointed at this proxy. With an HTTP proxy Chrome sends hostnames to the
// proxy and does not resolve them, so this proxy is the single place where DNS is answered,
// checked against the IP policy and pinned. Every request and every redirect hop Chrome makes
// passes through here.

export interface EgressBudgets {
  /** Connection attempts allowed per scan, blocked ones included. */
  maxRequests: number;
  /** Bytes relayed in both directions per scan. */
  maxBytes: number;
  /** Simultaneous connections to one host. */
  maxPerHost: number;
}

export const DEFAULT_BUDGETS: EgressBudgets = {
  maxRequests: 500,
  maxBytes: 25 * 1024 * 1024,
  maxPerHost: 6,
};

export interface EgressDecision {
  /** Milliseconds since the proxy started. */
  at: number;
  kind: 'http' | 'connect';
  host: string;
  port: number;
  /** The pinned address, when resolution succeeded. */
  ip?: string;
  allowed: boolean;
  /** Why it was blocked. */
  reason?: string;
}

export interface EgressStats {
  requests: number;
  bytes: number;
  blocked: number;
  budgetExhausted: boolean;
  /** Sockets currently open on either side. Must return to 0 after a scan. */
  openSockets: number;
}

export interface EgressProxy {
  /** Port on 127.0.0.1. */
  port: number;
  /** Value for Chrome's --proxy-server flag. */
  url: string;
  /** Every decision, in order. Feeds the network analyzers and the blocked-requests count. */
  readonly decisions: readonly EgressDecision[];
  stats(): EgressStats;
  close(): Promise<void>;
}

// Headers that describe one hop only and must not be forwarded.
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authorization',
  'proxy-authenticate',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

const UPSTREAM_IDLE_TIMEOUT_MS = 30_000;

const CONNECT_TARGET = /^(\[[0-9a-fA-F:.]+\]|[^:\s/[\]]+):(\d{1,5})$/;

function forwardHeaders(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const out: IncomingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!HOP_BY_HOP.has(name)) out[name] = value;
  }
  return out;
}

const stripBrackets = (host: string) =>
  host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;

export async function createEgressProxy(
  ctx: NetContext,
  budgets: EgressBudgets = DEFAULT_BUDGETS,
): Promise<EgressProxy> {
  const startedAt = Date.now();
  const decisions: EgressDecision[] = [];
  const sockets = new Set<Socket>();
  const activeByHost = new Map<string, number>();
  let requests = 0;
  let bytes = 0;
  let blocked = 0;
  let exhausted = false;

  const record = (d: Omit<EgressDecision, 'at'>) => {
    decisions.push({ at: Date.now() - startedAt, ...d });
    if (!d.allowed) blocked++;
  };

  const trackSocket = (s: Socket) => {
    sockets.add(s);
    s.once('close', () => sockets.delete(s));
    // An error on a socket we hold must never crash the process.
    s.on('error', () => s.destroy());
  };

  const countBytes = (n: number) => {
    bytes += n;
    if (!exhausted && bytes > budgets.maxBytes) {
      exhausted = true;
      record({ kind: 'connect', host: '*', port: 0, allowed: false, reason: 'budget_bytes' });
      // Over budget: cut everything that is open. New connections are refused below.
      for (const s of sockets) s.destroy();
    }
  };

  /**
   * Runs the policy for one connection attempt. On success the caller owns a "slot" for the
   * host and must call the returned release function exactly once when the connection ends.
   */
  async function admit(
    kind: 'http' | 'connect',
    rawHost: string,
    port: number,
  ): Promise<{ ok: true; pinned: Pinned; release: () => void } | { ok: false; reason: string }> {
    let host = stripBrackets(rawHost.toLowerCase());
    if (host.endsWith('.')) host = host.slice(0, -1);

    const refuse = (reason: string, ip?: string) => {
      record({ kind, host, port, allowed: false, reason, ...(ip ? { ip } : {}) });
      return { ok: false as const, reason };
    };

    requests++;
    if (exhausted) return refuse('budget_bytes');
    if (requests > budgets.maxRequests) return refuse('budget_requests');
    if ((activeByHost.get(host) ?? 0) >= budgets.maxPerHost) return refuse('budget_host');

    // Same port and hostname rules as URL intake. IP literals skip the name rules (they have
    // no name) and are judged by the IP policy inside resolvePinned instead.
    const extraPorts = ctx.testAllow ? [ctx.testAllow.port] : undefined;
    if (!isAllowedPort(port, extraPorts)) return refuse('bad_port');
    if (isIP(host) === 0) {
      const hostCheck = checkHostname(host, ctx.denylist);
      if (!hostCheck.ok) return refuse(hostCheck.reason);
    }

    const pinned = await resolvePinned(host, port, ctx);
    if (!pinned.ok) return refuse(pinned.error.reason);

    // Take the host slot only now that the request is allowed.
    activeByHost.set(host, (activeByHost.get(host) ?? 0) + 1);
    record({ kind, host, port, ip: pinned.value.address, allowed: true });
    let released = false;
    return {
      ok: true,
      pinned: pinned.value,
      release: () => {
        if (released) return;
        released = true;
        const left = (activeByHost.get(host) ?? 1) - 1;
        if (left <= 0) activeByHost.delete(host);
        else activeByHost.set(host, left);
      },
    };
  }

  const server: Server = createServer();
  server.on('connection', trackSocket);

  // Plain HTTP: Chrome sends the absolute URL in the request line.
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    void handleHttp(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
  });

  async function handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let target: URL;
    try {
      target = new URL(req.url ?? '');
    } catch {
      res.writeHead(400).end();
      return;
    }
    const port = target.port === '' ? 80 : Number(target.port);
    if (target.protocol !== 'http:') {
      record({ kind: 'http', host: target.hostname, port, allowed: false, reason: 'bad_scheme' });
      res.writeHead(403, { 'x-openhood-blocked': 'bad_scheme' }).end();
      return;
    }

    const slot = await admit('http', target.hostname, port);
    if (!slot.ok) {
      res.writeHead(403, { 'x-openhood-blocked': slot.reason }).end();
      return;
    }
    res.once('close', slot.release);

    const upstream = httpRequest({
      host: slot.pinned.address,
      port,
      method: req.method ?? 'GET',
      path: target.pathname + target.search,
      // The original name goes in Host; only the connection uses the pinned address.
      headers: { ...forwardHeaders(req.headers), host: target.host },
      timeout: UPSTREAM_IDLE_TIMEOUT_MS,
      // No connection pooling: every upstream socket closes with its request, so nothing is
      // left open after the scan.
      agent: false,
    });
    upstream.on('socket', trackSocket);
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502).end();
      else res.destroy();
    });
    upstream.on('response', (up) => {
      res.writeHead(up.statusCode ?? 502, forwardHeaders(up.headers));
      up.on('data', (chunk: Buffer) => countBytes(chunk.length));
      up.pipe(res);
    });
    req.on('data', (chunk: Buffer) => countBytes(chunk.length));
    req.on('aborted', () => upstream.destroy());
    req.pipe(upstream);
  }

  // HTTPS and WebSockets: Chrome asks for a raw tunnel with CONNECT host:port.
  server.on('connect', (req: IncomingMessage, client: Socket, head: Buffer) => {
    client.on('error', () => client.destroy());
    void handleConnect(req, client, head).catch(() => client.destroy());
  });

  async function handleConnect(req: IncomingMessage, client: Socket, head: Buffer): Promise<void> {
    // The request target is "host:port" or "[v6 address]:port". Parsed by hand because the URL
    // parser hides default ports (it would report port 80 as no port).
    const match = CONNECT_TARGET.exec(req.url ?? '');
    const port = match ? Number(match[2]) : NaN;
    if (!match || port < 1 || port > 65535) {
      client.end('HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n');
      return;
    }
    const host = match[1] as string;

    const slot = await admit('connect', host, port);
    if (!slot.ok) {
      client.end(
        `HTTP/1.1 403 Forbidden\r\nx-openhood-blocked: ${slot.reason}\r\nconnection: close\r\n\r\n`,
      );
      return;
    }
    if (client.destroyed) {
      slot.release();
      return;
    }

    const upstream: Socket = netConnect({ host: slot.pinned.address, port });
    trackSocket(upstream);
    upstream.setTimeout(UPSTREAM_IDLE_TIMEOUT_MS, () => upstream.destroy());
    const closeBoth = () => {
      upstream.destroy();
      client.destroy();
    };
    upstream.once('close', () => {
      slot.release();
      client.destroy();
    });
    client.once('close', closeBoth);
    upstream.once('error', () => {
      if (!client.destroyed && !client.writableEnded) {
        client.end('HTTP/1.1 502 Bad Gateway\r\nconnection: close\r\n\r\n');
      }
      closeBoth();
    });
    upstream.once('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) upstream.write(head);
      client.on('data', (c: Buffer) => countBytes(c.length));
      upstream.on('data', (c: Buffer) => countBytes(c.length));
      client.pipe(upstream);
      upstream.pipe(client);
    });
  }

  // Never listen on anything but loopback: this proxy has no authentication.
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string')
    throw new Error('egress proxy failed to listen');

  return {
    port: address.port,
    url: `http://127.0.0.1:${address.port}`,
    decisions,
    stats: () => ({
      requests,
      bytes,
      blocked,
      budgetExhausted: exhausted,
      openSockets: sockets.size,
    }),
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
