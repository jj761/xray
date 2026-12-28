// Calls to our own API. The browser only ever talks to this origin.

import type { Report } from '@openhood/shared';
import { SAMPLE_ID } from '../sample/id.js';

export type SubmitOutcome =
  | { kind: 'started'; scanId: string }
  | { kind: 'cached'; reportId: string }
  | { kind: 'refused'; reason: string }
  | {
      kind: 'wait';
      reason: 'rate_limited' | 'domain_cooldown' | 'busy' | 'daily_capacity';
      retryAfter: number;
    }
  | { kind: 'offline' };

export async function submitScan(url: string, force = false): Promise<SubmitOutcome> {
  let res: Response;
  try {
    res = await fetch('/api/scans', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(force ? { url, force } : { url }),
    });
  } catch {
    return { kind: 'offline' };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 202 && typeof body.scanId === 'string') {
    return { kind: 'started', scanId: body.scanId };
  }
  if (res.status === 200 && typeof body.reportId === 'string') {
    return { kind: 'cached', reportId: body.reportId };
  }
  if ((res.status === 429 || res.status === 503) && typeof body.reason === 'string') {
    const retry = Number(body.retryAfter ?? res.headers.get('retry-after') ?? 60);
    return {
      kind: 'wait',
      reason: body.reason as Extract<SubmitOutcome, { kind: 'wait' }>['reason'],
      retryAfter: Number.isFinite(retry) ? retry : 60,
    };
  }
  if (res.status === 400) {
    return {
      kind: 'refused',
      reason: typeof body.reason === 'string' ? body.reason : 'invalid_request',
    };
  }
  return { kind: 'offline' };
}

export class NotFoundError extends Error {}

export async function fetchReport(id: string): Promise<Report> {
  // The sample report is built into the app, so the design can be checked without a scan.
  if (id === SAMPLE_ID) return (await import('../sample/harbourline.js')).sampleReport;
  const res = await fetch(`/api/reports/${encodeURIComponent(id)}`);
  if (res.status === 404) throw new NotFoundError(id);
  if (!res.ok) throw new Error(`report request failed with ${res.status}`);
  return (await res.json()) as Report;
}
