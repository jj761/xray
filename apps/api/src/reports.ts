import {
  FailReasonSchema,
  REPORT_SCHEMA_VERSION,
  ReportSchema,
  SECTION_NAMES,
  type Report,
  type ScanEvent,
} from '@openhood/shared';
import type { Db } from './db.js';

/** Loads a stored report, validated against the shared schema before it leaves the API. */
export async function loadReport(db: Db, scanId: string): Promise<Report | undefined> {
  const row = await db
    .selectFrom('scans')
    .innerJoin('reports', 'reports.scan_id', 'scans.id')
    .select([
      'scans.id',
      'scans.input_url',
      'scans.final_url',
      'scans.created_at',
      'scans.finished_at',
      'reports.sections',
      'reports.grades',
      'reports.ruleset_version',
    ])
    .where('scans.id', '=', scanId)
    .executeTakeFirst();
  if (!row) return undefined;

  const report = ReportSchema.safeParse({
    schemaVersion: REPORT_SCHEMA_VERSION,
    scanId: row.id,
    inputUrl: row.input_url,
    finalUrl: row.final_url,
    createdAt: row.created_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
    sections: row.sections,
    grades: row.grades,
    rulesetVersion: row.ruleset_version,
  });
  if (!report.success)
    throw new Error(`stored report ${scanId} is invalid: ${report.error.message}`);
  return report.data;
}

/**
 * The event sequence for a scan whose live stream has expired, rebuilt from storage so an old
 * link still plays back. Returns undefined when no such scan exists.
 */
export async function replayEvents(db: Db, scanId: string): Promise<ScanEvent[] | undefined> {
  const scan = await db
    .selectFrom('scans')
    .select(['status', 'fail_reason', 'created_at', 'finished_at'])
    .where('id', '=', scanId)
    .executeTakeFirst();
  if (!scan) return undefined;

  if (scan.status === 'done') {
    const report = await loadReport(db, scanId);
    if (!report) return [{ type: 'error', reason: 'internal_error' }];
    const events: ScanEvent[] = [];
    for (const name of SECTION_NAMES) {
      const section = report.sections[name];
      if (!section) continue;
      events.push({
        type: 'section',
        section: name,
        status: section.status,
        ...(section.reason !== undefined ? { reason: section.reason } : {}),
        ...(section.data !== undefined ? { data: section.data } : {}),
      });
    }
    const durationMs = scan.finished_at
      ? scan.finished_at.getTime() - scan.created_at.getTime()
      : 0;
    events.push({ type: 'done', reportId: scanId, durationMs: Math.max(0, durationMs) });
    return events;
  }

  const reason = FailReasonSchema.safeParse(scan.fail_reason);
  return [
    {
      type: 'error',
      reason: scan.status === 'failed' && reason.success ? reason.data : 'internal_error',
    },
  ];
}
