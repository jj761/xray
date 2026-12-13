import {
  CRUX_FAILED,
  CRUX_NO_DATA,
  CRUX_NOT_CONFIGURED,
  cruxFromRecord,
  cruxMissing,
  type CruxPart,
} from '@xray/analyzers';

// Calls the Chrome UX Report API: first for the exact URL, then for its origin when Google has
// no record for the URL (HTTP 404). Only Google's fixed endpoint is contacted, never the
// scanned site, so this does not go through the egress proxy.

export const CRUX_ENDPOINT = 'https://chromeuxreport.googleapis.com/v1/records:queryRecord';

/**
 * Phone data, to match Lighthouse's mobile run. The section does not mix in desktop users, so
 * a site with only desktop traffic shows "no data" rather than numbers from another device.
 */
export const CRUX_FORM_FACTOR = 'PHONE';
export const CRUX_TIMEOUT_MS = 5000;

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ status: number; json: () => Promise<unknown> }>;

export interface CruxOptions {
  apiKey: string | undefined;
  fetch?: FetchLike;
  timeoutMs?: number;
}

type Answer = { kind: 'record'; body: unknown } | { kind: 'none' } | { kind: 'error' };

async function query(
  key: { url: string } | { origin: string },
  apiKey: string,
  doFetch: FetchLike,
  signal: AbortSignal,
): Promise<Answer> {
  try {
    // The key goes in a header, not the URL, so it cannot end up in a logged request line.
    const res = await doFetch(CRUX_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ ...key, formFactor: CRUX_FORM_FACTOR }),
      signal,
    });
    if (res.status === 404) return { kind: 'none' };
    if (res.status !== 200) return { kind: 'error' };
    return { kind: 'record', body: await res.json() };
  } catch {
    return { kind: 'error' };
  }
}

/** URL-level record, else origin-level, else the reason there is none. Never throws. */
export async function fetchCrux(pageUrl: string, options: CruxOptions): Promise<CruxPart> {
  if (!options.apiKey) return cruxMissing(CRUX_NOT_CONFIGURED);
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return cruxMissing(CRUX_FAILED);
  }
  page.hash = '';
  const doFetch = options.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const signal = AbortSignal.timeout(options.timeoutMs ?? CRUX_TIMEOUT_MS);

  const byUrl = await query({ url: page.href }, options.apiKey, doFetch, signal);
  if (byUrl.kind === 'record') {
    const part = cruxFromRecord(byUrl.body, 'url');
    if (part.level !== null) return part;
  } else if (byUrl.kind === 'error') {
    return cruxMissing(CRUX_FAILED);
  }

  const byOrigin = await query({ origin: page.origin }, options.apiKey, doFetch, signal);
  if (byOrigin.kind === 'record') return cruxFromRecord(byOrigin.body, 'origin');
  if (byOrigin.kind === 'none') return cruxMissing(CRUX_NO_DATA);
  return cruxMissing(CRUX_FAILED);
}
