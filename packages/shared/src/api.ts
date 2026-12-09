import { z } from 'zod';

/** Body of POST /api/scans. */
export const ScanRequestSchema = z
  .object({
    url: z.string().min(1).max(4096),
    force: z.boolean().optional(),
  })
  .strict();
export type ScanRequest = z.infer<typeof ScanRequestSchema>;

/** Reasons the API gives for refusing a scan request. */
export type ApiRefusal =
  'invalid_request' | 'rate_limited' | 'domain_cooldown' | 'busy' | 'daily_capacity';
