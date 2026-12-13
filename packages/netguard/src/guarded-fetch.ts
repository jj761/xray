import { request } from 'undici';
import { getDispatcher } from './connector.js';
import type { NetContext } from './context.js';
import { findGuardError, type GuardFailure, type GuardReason } from './errors.js';
import { err, ok, type Result } from './result.js';

export const MAX_REDIRECTS = 5;
export const HTML_BODY_CAP = 5 * 1024 * 1024;
export const SMALL_BODY_CAP = 512 * 1024;
export const REQUEST_TIMEOUT_MS = 10_000;

export interface Hop {
  url: string;
  status?: number;
  /** The address the connection went to (the pinned address). */
  ip?: string;
  /** Redirect target, as sent by the server. */
  location?: string;
  /** Set on the hop whose NEXT step was refused, or on a hop that failed. */
  blocked?: GuardReason;
}

export interface FetchOptions {
  /** POST is for fixed API endpoints (the Chrome UX Report); it never follows redirects. */
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  /** Request body, POST only. */
  body?: string;
  maxBodyBytes?: number;
  maxRedirects?: number;
  timeoutMs?: number;
}

export interface FetchResponse {
  finalUrl: string;
  status: number;
  headers: Record<string, string | string[]>;
  body: Buffer;
  /** True when the body was cut at maxBodyBytes. */
  truncated: boolean;
  chain: Hop[];
}

export interface FetchFailure extends GuardFailure {
  chain: Hop[];
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const TLS_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'HOSTNAME_MISMATCH',
]);

function classify(error: unknown): GuardFailure {
  const guard = findGuardError(error);
  if (guard) return guard.failure;
  const e = error as { code?: string; name?: string; message?: string; cause?: { code?: string } };
  const code = e.code ?? e.cause?.code ?? '';
  const detail = `${e.name ?? 'Error'} ${code} ${e.message ?? ''}`.trim();
  if (
    e.name === 'TimeoutError' ||
    e.name === 'AbortError' ||
    code.includes('TIMEOUT') ||
    code === 'ETIMEDOUT'
  ) {
    return { reason: 'timeout', detail };
  }
  if (TLS_CODES.has(code) || code.startsWith('ERR_SSL') || code.startsWith('ERR_TLS')) {
    return { reason: 'tls_error', detail };
  }
  if (code.startsWith('UND_ERR_') && !code.includes('CONNECT'))
    return { reason: 'response_error', detail };
  return { reason: 'connect_error', detail };
}

/**
 * Fetches a URL for the scanner (PLAN.md section 6.4).
 *
 * Redirects are never followed by the HTTP client. This function follows them itself and
 * sends every Location through full URL intake and pinned resolution again, so a redirect to
 * http://169.254.169.254/, to file:// or to a name that resolves to a private address stops
 * at that hop. The returned chain records every hop and the address it connected to.
 */
export async function guardedFetch(
  rawUrl: string,
  ctx: NetContext,
  options: FetchOptions = {},
): Promise<Result<FetchResponse, FetchFailure>> {
  const method = options.method ?? 'GET';
  const maxBytes = options.maxBodyBytes ?? HTML_BODY_CAP;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const chain: Hop[] = [];

  const first = ctx.parse(rawUrl);
  if (!first.ok) return err({ reason: first.error, detail: 'input URL rejected', chain });
  let target = first.value;
  let redirects = 0;

  for (;;) {
    const hop: Hop = { url: target.url };
    chain.push(hop);
    try {
      const res = await request(target.url, {
        method,
        ...(method === 'POST' ? { body: options.body ?? '' } : {}),
        dispatcher: getDispatcher(ctx),
        signal: AbortSignal.timeout(timeoutMs),
        headersTimeout: timeoutMs,
        bodyTimeout: timeoutMs,
        headers: {
          // identity: we do not decompress, so we never ask for compressed bodies.
          'user-agent': ctx.userAgent,
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          'accept-encoding': 'identity',
          ...options.headers,
        },
      });
      hop.status = res.statusCode;
      const ip = ctx.pinned.get(target.hostname);
      if (ip !== undefined) hop.ip = ip;

      const locationHeader = res.headers['location'];
      const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader;
      // A POST is not repeated at another address: its redirect is returned as the answer.
      if (REDIRECT_STATUSES.has(res.statusCode) && location && method !== 'POST') {
        hop.location = location;
        res.body.destroy();
        if (redirects >= maxRedirects) {
          hop.blocked = 'too_many_redirects';
          return err({
            reason: 'too_many_redirects',
            detail: `more than ${maxRedirects} redirects`,
            chain,
          });
        }
        redirects++;
        let next: string;
        try {
          next = new URL(location, target.url).href;
        } catch {
          hop.blocked = 'bad_redirect';
          return err({ reason: 'bad_redirect', detail: 'unparseable Location header', chain });
        }
        // The redirect target gets the full intake checks, like a URL typed by the user.
        const parsed = ctx.parse(next);
        if (!parsed.ok) {
          hop.blocked = parsed.error;
          return err({
            reason: parsed.error,
            detail: `redirect target refused: ${parsed.error}`,
            chain,
          });
        }
        target = parsed.value;
        continue;
      }

      const chunks: Buffer[] = [];
      let total = 0;
      let truncated = false;
      if (method === 'HEAD') {
        res.body.destroy();
      } else {
        for await (const chunk of res.body as AsyncIterable<Buffer>) {
          total += chunk.length;
          if (total > maxBytes) {
            const keep = chunk.length - (total - maxBytes);
            if (keep > 0) chunks.push(chunk.subarray(0, keep));
            truncated = true;
            res.body.destroy();
            break;
          }
          chunks.push(chunk);
        }
      }
      return ok({
        finalUrl: target.url,
        status: res.statusCode,
        headers: res.headers as Record<string, string | string[]>,
        body: Buffer.concat(chunks),
        truncated,
        chain,
      });
    } catch (error) {
      const failure = classify(error);
      hop.blocked = failure.reason;
      return err({ ...failure, chain });
    }
  }
}
