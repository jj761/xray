import { guardedFetch, type NetContext, SMALL_BODY_CAP } from '@openhood/netguard';
import {
  CRUX_FAILED,
  CRUX_NO_DATA,
  CRUX_NOT_CONFIGURED,
  cruxFromRecord,
  cruxMissing,
  type CruxPart,
} from '@openhood/analyzers';

// Calls the Chrome UX Report API: first for the exact URL, then for its origin when Google has
// no record for the URL (HTTP 404). The request goes through guardedFetch like every other
// outbound request, so Google's endpoint gets the same address checks.

export const CRUX_ENDPOINT = 'https://chromeuxreport.googleapis.com/v1/records:queryRecord';

/**
 * Phone data, to match Lighthouse's mobile run. The section does not mix in desktop users, so
 * a site with only desktop traffic shows "no data" rather than numbers from another device.
 */
export const CRUX_FORM_FACTOR = 'PHONE';
export const CRUX_TIMEOUT_MS = 5000;

/** Sends one POST and returns the status and the parsed JSON body; throws on network errors. */
export type CruxPost = (
  url: string,
  request: { headers: Record<string, string>; body: string; timeoutMs: number },
) => Promise<{ status: number; body: unknown }>;

/** The production poster: guardedFetch with the scan's network context. */
export function cruxPost(ctx: NetContext): CruxPost {
  return async (url, request) => {
    const res = await guardedFetch(url, ctx, {
      method: 'POST',
      headers: { accept: 'application/json', ...request.headers },
      body: request.body,
      timeoutMs: request.timeoutMs,
      maxBodyBytes: SMALL_BODY_CAP,
      maxRedirects: 0,
    });
    if (!res.ok) throw new Error(`${res.error.reason}: ${res.error.detail}`);
    if (res.value.truncated) throw new Error('answer too large');
    let body: unknown;
    try {
      body = JSON.parse(res.value.body.toString('utf8'));
    } catch {
      body = null;
    }
    return { status: res.value.status, body };
  };
}

export interface CruxOptions {
  apiKey: string | undefined;
  post: CruxPost;
  timeoutMs?: number;
}

type Answer = { kind: 'record'; body: unknown } | { kind: 'none' } | { kind: 'error' };

async function query(
  key: { url: string } | { origin: string },
  options: CruxOptions & { apiKey: string },
): Promise<Answer> {
  try {
    // The key goes in a header, not the URL, so it cannot end up in a logged request line.
    const res = await options.post(CRUX_ENDPOINT, {
      headers: { 'content-type': 'application/json', 'x-goog-api-key': options.apiKey },
      body: JSON.stringify({ ...key, formFactor: CRUX_FORM_FACTOR }),
      timeoutMs: options.timeoutMs ?? CRUX_TIMEOUT_MS,
    });
    if (res.status === 404) return { kind: 'none' };
    if (res.status !== 200) return { kind: 'error' };
    return { kind: 'record', body: res.body };
  } catch {
    return { kind: 'error' };
  }
}

/** URL-level record, else origin-level, else the reason there is none. Never throws. */
export async function fetchCrux(pageUrl: string, options: CruxOptions): Promise<CruxPart> {
  const apiKey = options.apiKey;
  if (!apiKey) return cruxMissing(CRUX_NOT_CONFIGURED);
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return cruxMissing(CRUX_FAILED);
  }
  page.hash = '';
  const withKey = { ...options, apiKey };

  const byUrl = await query({ url: page.href }, withKey);
  if (byUrl.kind === 'record') {
    const part = cruxFromRecord(byUrl.body, 'url');
    if (part.level !== null) return part;
  } else if (byUrl.kind === 'error') {
    return cruxMissing(CRUX_FAILED);
  }

  const byOrigin = await query({ origin: page.origin }, withKey);
  if (byOrigin.kind === 'record') return cruxFromRecord(byOrigin.body, 'origin');
  if (byOrigin.kind === 'none') return cruxMissing(CRUX_NO_DATA);
  return cruxMissing(CRUX_FAILED);
}
