import { z } from 'zod';
import { FailReasonSchema } from './fail-reason.js';
import { SECTION_DATA_SCHEMAS, SectionNameSchema } from './sections.js';

export const StageSchema = z.enum([
  'queued',
  'intake',
  'quick',
  'recording',
  'lighthouse',
  'analyzing',
]);
export type Stage = z.infer<typeof StageSchema>;

export const ScanEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('status'),
    stage: StageSchema,
    position: z.number().int().positive().optional(),
  }),
  z.object({
    type: z.literal('section'),
    section: SectionNameSchema,
    status: z.enum(['ok', 'partial', 'failed']),
    reason: FailReasonSchema.optional(),
    data: z.unknown().optional(),
  }),
  z.object({
    type: z.literal('done'),
    reportId: z.string(),
    durationMs: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal('error'), reason: FailReasonSchema }),
]);
export type ScanEvent = z.infer<typeof ScanEventSchema>;

export type SectionEvent = Extract<ScanEvent, { type: 'section' }>;

export function isTerminalEvent(event: ScanEvent): boolean {
  return event.type === 'done' || event.type === 'error';
}

/** Checks a section event against the data schema of its section and its status rules. */
function checkSectionEvent(event: SectionEvent): string | undefined {
  if (event.status === 'failed') {
    return event.reason === undefined ? 'failed section without a reason' : undefined;
  }
  const schema = SECTION_DATA_SCHEMAS[event.section];
  if (schema === undefined) return `no data schema for section ${event.section}`;
  const parsed = schema.safeParse(event.data);
  return parsed.success ? undefined : `section ${event.section} data is invalid`;
}

export type DecodedEvent = { event: ScanEvent; problem?: string };

/**
 * Turns the text of a stream entry into an event the rest of the system can trust.
 *
 * The API validates everything a worker sends (PLAN.md section 8.1). An invalid section event
 * is replaced by a failed section with reason internal_error, so the scan still finishes and
 * the problem is visible. Text that is not an event at all returns undefined (and is logged by
 * the caller).
 */
export function decodeEvent(raw: string): DecodedEvent | undefined {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const parsed = ScanEventSchema.safeParse(json);
  if (!parsed.success) {
    // Salvage the section name if there is one, so the report can show which section broke.
    const maybe = z
      .object({ type: z.literal('section'), section: SectionNameSchema })
      .safeParse(json);
    if (maybe.success) {
      return {
        event: {
          type: 'section',
          section: maybe.data.section,
          status: 'failed',
          reason: 'internal_error',
        },
        problem: 'section event failed schema validation',
      };
    }
    return undefined;
  }
  const event = parsed.data;
  if (event.type === 'section') {
    const problem = checkSectionEvent(event);
    if (problem !== undefined) {
      return {
        event: {
          type: 'section',
          section: event.section,
          status: 'failed',
          reason: 'internal_error',
        },
        problem,
      };
    }
  }
  return { event };
}
