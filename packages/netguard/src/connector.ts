import { isIP } from 'node:net';
import { Agent, buildConnector } from 'undici';
import type { NetContext } from './context.js';
import { GuardError } from './errors.js';
import { resolvePinned } from './pin.js';

export const CONNECT_TIMEOUT_MS = 5000;

const stripBrackets = (host: string) =>
  host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;

/**
 * The undici dispatcher every non-browser request goes through (PLAN.md section 6.4).
 *
 * undici asks this connect function for a socket. We resolve the hostname ourselves, check the
 * answers, and then hand undici the IP address instead of the name:
 * - the TCP connection goes to the pinned IP, so DNS is never consulted a second time;
 * - `servername` stays the original hostname, so TLS SNI and certificate verification still
 *   check the certificate against the site's name;
 * - the HTTP Host header is set by undici from the URL, so it is the original name too.
 */
export function createDispatcher(ctx: NetContext): Agent {
  const connectSocket = buildConnector({ timeout: CONNECT_TIMEOUT_MS });
  return new Agent({
    connect: (opts, callback) => {
      const host = stripBrackets(opts.hostname);
      const port = Number(opts.port) || (opts.protocol === 'https:' ? 443 : 80);
      resolvePinned(host, port, ctx).then(
        (pinned) => {
          if (!pinned.ok) {
            callback(new GuardError(pinned.error), null);
            return;
          }
          connectSocket(
            {
              ...opts,
              hostname: pinned.value.address,
              servername: opts.servername ?? (isIP(host) === 0 ? host : undefined),
            } as typeof opts,
            callback,
          );
        },
        (error: unknown) =>
          callback(error instanceof Error ? error : new Error(String(error)), null),
      );
    },
    keepAliveTimeout: 4000,
    keepAliveMaxTimeout: 4000,
  });
}

/** Returns the scan's dispatcher, creating it on first use. */
export function getDispatcher(ctx: NetContext): Agent {
  ctx.dispatcher ??= createDispatcher(ctx);
  return ctx.dispatcher;
}
