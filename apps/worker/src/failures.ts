import type { FailReason } from '@openhood/shared';
import type { GuardFailure } from '@openhood/netguard';

/** Turns a network layer failure into the reason code shown in the report (PLAN.md section 7.3). */
export function toFailReason(failure: GuardFailure): FailReason {
  switch (failure.reason) {
    case 'dns_failed':
      return failure.detail.includes('nxdomain') ? 'dns_nxdomain' : 'dns_error';
    case 'timeout':
      return 'timeout';
    case 'tls_error':
      return 'tls_error';
    case 'connect_error':
      return 'connect_error';
    case 'response_error':
    case 'bad_redirect':
      return 'http_error';
    case 'too_many_redirects':
      return 'too_many_redirects';
    case 'denylisted':
      return 'denylisted';
    // Everything left means the target (or a redirect target) is not one we may contact.
    default:
      return 'unsafe_target';
  }
}
