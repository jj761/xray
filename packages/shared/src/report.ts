import { z } from 'zod';
import { FailReasonSchema } from './fail-reason.js';
import { SectionNameSchema } from './sections.js';

export const REPORT_SCHEMA_VERSION = 1;

export const ReportSectionSchema = z.object({
  status: z.enum(['ok', 'partial', 'failed']),
  reason: FailReasonSchema.optional(),
  data: z.unknown().optional(),
});
export type ReportSection = z.infer<typeof ReportSectionSchema>;

/** The sections object stored in reports.sections. */
export const ReportSectionsSchema = z.partialRecord(SectionNameSchema, ReportSectionSchema);
export type ReportSections = z.infer<typeof ReportSectionsSchema>;

/** Grade per section, filled in from M5 on. Overview and tech have no grade. */
export const GradesSchema = z.record(z.string(), z.string());

export const ReportSchema = z.object({
  schemaVersion: z.literal(REPORT_SCHEMA_VERSION),
  scanId: z.string(),
  inputUrl: z.string(),
  finalUrl: z.string().nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  sections: ReportSectionsSchema,
  grades: GradesSchema,
  /** Version of the detection rules used. Empty until the detection engine exists (M4). */
  rulesetVersion: z.string(),
});
export type Report = z.infer<typeof ReportSchema>;
