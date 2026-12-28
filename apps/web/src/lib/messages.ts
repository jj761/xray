// What the interface says when a scan cannot start or does not finish. Every reason the API and
// the worker can return has a sentence here; a test checks that none is missing.

import type { ApiRefusal, FailReason } from '@openhood/shared';
import { formatWait } from './format.js';

/** Reasons the URL intake gives (packages/netguard parse-url), plus a malformed request. */
export type IntakeReason =
  | 'too_long'
  | 'invalid_characters'
  | 'invalid_url'
  | 'bad_scheme'
  | 'credentials'
  | 'bad_port'
  | 'ip_literal'
  | 'bad_hostname'
  | 'denylisted'
  | 'invalid_request';

/** Shown under the address field. */
export const INTAKE_TEXT: Record<IntakeReason, string> = {
  invalid_url: 'This does not look like a web address. Try something like example.com.',
  invalid_request: 'This does not look like a web address. Try something like example.com.',
  too_long: 'This address is longer than 2,048 characters.',
  invalid_characters: 'The address contains characters that cannot appear in a web address.',
  bad_scheme: 'Only http and https pages can be scanned.',
  credentials: 'Remove the user name or password from the address. Openhood never logs in.',
  bad_port: 'Only ports 80, 443, 8080 and 8443 can be scanned.',
  ip_literal: 'This is an IP address. Openhood scans public sites by name, such as example.com.',
  bad_hostname: 'This name cannot be a public site, for example localhost or a name with no dot.',
  denylisted: 'The owner of this site asked not to be scanned.',
};

export function intakeText(reason: string): string {
  return INTAKE_TEXT[reason as IntakeReason] ?? INTAKE_TEXT.invalid_url;
}

/** Refusals that come with a wait, from the 429 and 503 answers. */
export type WaitReason = Exclude<ApiRefusal, 'invalid_request'>;

export function waitText(reason: WaitReason, retryAfterSec: number): string {
  const wait = formatWait(retryAfterSec);
  switch (reason) {
    case 'domain_cooldown':
      return `Another page on this site was scanned less than a minute ago. Try again in ${wait}.`;
    case 'rate_limited':
      return `You have started several scans in a short time. Try again in ${wait}.`;
    case 'busy':
      return `Too many scans are waiting. Try again in about ${wait}.`;
    case 'daily_capacity':
      return `Openhood is at its limit for today. New scans start in ${wait}. Reports already made still open.`;
  }
}

/** Headline after "The scan stopped:", and what the page offers next. */
export const FAIL_TEXT: Record<FailReason, { headline: string; retry: boolean }> = {
  timeout: { headline: 'the site did not answer in time.', retry: true },
  connect_error: { headline: 'we could not connect to the site.', retry: true },
  dns_nxdomain: { headline: 'this domain name does not exist.', retry: false },
  dns_error: { headline: 'the domain name could not be looked up.', retry: true },
  tls_error: { headline: 'the secure connection could not be verified.', retry: false },
  http_error: { headline: 'the site answered in a way we could not read.', retry: true },
  too_many_redirects: { headline: 'the site redirects more than 5 times.', retry: false },
  blocked_by_site: { headline: 'this site blocks automated visitors.', retry: false },
  robots_disallowed: { headline: "the site's robots.txt asks us to stay away.", retry: false },
  budget_exceeded: { headline: 'the page asked for more than one scan allows.', retry: false },
  unsafe_target: { headline: 'the address leads somewhere we may not contact.', retry: false },
  denylisted: { headline: 'the owner of this site asked not to be scanned.', retry: false },
  internal_error: {
    headline: 'something went wrong inside Openhood. This is our fault.',
    retry: true,
  },
};

/** The reason as a sentence on its own: "The site did not answer in time." */
export function failSentence(reason: FailReason): string {
  const h = FAIL_TEXT[reason]?.headline ?? FAIL_TEXT.internal_error.headline;
  return h.charAt(0).toUpperCase() + h.slice(1);
}
