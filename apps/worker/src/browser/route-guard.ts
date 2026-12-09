import { isAllowedPort, isIpLiteralHost, isPublicAddress, type NetContext } from '@xray/netguard';
import type { BrowserContext } from 'playwright';

// Defense layer 1 (PLAN.md section 6.7): Playwright route interception on every context.
// The egress proxy is the real boundary; this layer stops the obvious cases inside the browser
// before a request even reaches the proxy: wrong scheme, port outside the allowlist, and IP
// literal hosts that fail the IP policy. Hostnames are left to the proxy, which is the one
// place DNS is answered and pinned.
//
// WebSockets are not routed by this layer; they reach the proxy as CONNECT tunnels and are
// judged there.

export type BrowserUrlVerdict = { ok: true } | { ok: false; reason: string };

// Schemes the browser handles without the network.
const LOCAL_SCHEMES = new Set(['data:', 'blob:', 'about:']);
const NETWORK_SCHEMES = new Map([
  ['http:', 80],
  ['https:', 443],
  ['ws:', 80],
  ['wss:', 443],
]);

export function checkBrowserUrl(raw: string, ctx: NetContext): BrowserUrlVerdict {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'bad_url' };
  }
  if (LOCAL_SCHEMES.has(url.protocol)) return { ok: true };
  const defaultPort = NETWORK_SCHEMES.get(url.protocol);
  if (defaultPort === undefined) return { ok: false, reason: 'bad_scheme' };
  if (url.username !== '' || url.password !== '') return { ok: false, reason: 'credentials' };

  const port = url.port === '' ? defaultPort : Number(url.port);
  const extra = ctx.testAllow ? [ctx.testAllow.port] : undefined;
  if (!isAllowedPort(port, extra)) return { ok: false, reason: 'bad_port' };

  // WHATWG URL hostnames are normalized: IPv4 is dotted, IPv6 is in brackets.
  if (isIpLiteralHost(url.hostname)) {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const isTestTarget = ctx.testAllow?.address === host && ctx.testAllow.port === port;
    if (!isTestTarget) {
      const verdict = isPublicAddress(host);
      if (!verdict.ok) return { ok: false, reason: 'blocked_address' };
    }
  }
  return { ok: true };
}

export interface RouteGuardLog {
  blocked: number;
  samples: Array<{ url: string; reason: string }>;
}

/** Installs the guard on a context. The returned log counts what it stopped. */
export async function installRouteGuard(
  context: BrowserContext,
  ctx: NetContext,
): Promise<RouteGuardLog> {
  const log: RouteGuardLog = { blocked: 0, samples: [] };
  await context.route('**/*', async (route) => {
    const verdict = checkBrowserUrl(route.request().url(), ctx);
    if (verdict.ok) {
      await route.continue().catch(() => undefined);
      return;
    }
    log.blocked++;
    if (log.samples.length < 50) {
      // Query strings are dropped: they may carry data the page put there.
      const shown = route.request().url().split('?')[0] ?? '';
      log.samples.push({ url: shown.slice(0, 200), reason: verdict.reason });
    }
    await route.abort('blockedbyclient').catch(() => undefined);
  });
  return log;
}
