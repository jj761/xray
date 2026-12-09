import { z } from 'zod';

/** Why a stage or a whole scan failed (PLAN.md section 7.3, extended in docs/DECISIONS notes). */
export const FAIL_REASONS = [
  'blocked_by_site',
  'timeout',
  'tls_error',
  'dns_nxdomain',
  'dns_error',
  'http_error',
  'budget_exceeded',
  'robots_disallowed',
  'internal_error',
  'unsafe_target',
  'too_many_redirects',
  'denylisted',
  'connect_error',
] as const;

export const FailReasonSchema = z.enum(FAIL_REASONS);
export type FailReason = z.infer<typeof FailReasonSchema>;

/**
 * Plain sentences shown to users next to a failed section (honesty rule H3: missing data is
 * displayed as missing, with the reason).
 */
export const FAIL_REASON_TEXT: Record<FailReason, string> = {
  blocked_by_site: 'This site blocks automated visitors.',
  timeout: 'The site did not answer in time.',
  tls_error: 'The site presented a certificate or secure connection that could not be verified.',
  dns_nxdomain: 'This domain name does not exist.',
  dns_error: 'The domain name could not be looked up.',
  http_error: 'The site answered in a way the scanner could not read.',
  budget_exceeded: 'The page asked for more than the scanner allows per scan.',
  robots_disallowed: "The site's robots.txt asks this scanner to stay away.",
  internal_error: 'Something went wrong inside the scanner.',
  unsafe_target: 'The address leads to a place the scanner is not allowed to contact.',
  too_many_redirects: 'The site redirects more than 5 times.',
  denylisted: 'The owner of this site asked not to be scanned.',
  connect_error: 'The scanner could not connect to the site.',
};
