// A stand-in API for the browser tests: answers scan requests, streams events and serves reports.

import type { Page } from '@playwright/test';
import type { Report, ScanEvent } from '@openhood/shared';
import { sampleReport } from '../src/sample/harbourline.js';

export const SCAN_ID = 'Ab12Cd34Ef';

export function reportWithId(id: string): Report {
  return {
    ...sampleReport,
    scanId: id,
    finishedAt: new Date(Date.now() - 3_600_000).toISOString(),
  };
}

/** The events of a scan that finishes, in the order the worker sends them. */
export function finishedScanEvents(id: string): ScanEvent[] {
  const s = sampleReport.sections;
  return [
    { type: 'status', stage: 'queued', position: 2 },
    { type: 'status', stage: 'intake' },
    { type: 'status', stage: 'quick' },
    { type: 'section', section: 'overview', status: 'ok', data: s.overview!.data },
    { type: 'section', section: 'tech', status: 'ok', data: s.tech!.data },
    { type: 'section', section: 'security', status: 'ok', data: s.security!.data },
    { type: 'status', stage: 'recording' },
    { type: 'status', stage: 'lighthouse' },
    { type: 'section', section: 'speed', status: 'partial', data: s.speed!.data },
    { type: 'status', stage: 'analyzing' },
    { type: 'done', reportId: id, durationMs: 71_000 },
  ];
}

export function sse(events: ScanEvent[]): string {
  return events
    .map((e, i) => `id: ${i + 1}-0\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    .join('');
}

export async function mockApi(
  page: Page,
  opts: {
    submit?: { status: number; body: unknown };
    events?: ScanEvent[];
    reports?: Record<string, Report>;
  },
) {
  await page.route('**/api/scans', (route) =>
    route.fulfill({
      status: opts.submit?.status ?? 202,
      contentType: 'application/json',
      body: JSON.stringify(opts.submit?.body ?? { scanId: SCAN_ID, cached: false }),
    }),
  );
  await page.route('**/api/scans/*/events*', (route) =>
    opts.events
      ? route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse(opts.events) })
      : route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: '{"reason":"not_found"}',
        }),
  );
  await page.route('**/api/reports/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    const report = opts.reports?.[id];
    return report
      ? route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(report),
        })
      : route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: '{"reason":"not_found"}',
        });
  });
}
