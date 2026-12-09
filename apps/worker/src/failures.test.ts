import { describe, expect, it } from 'vitest';
import { toFailReason } from './failures.js';

describe('toFailReason', () => {
  it.each([
    [{ reason: 'dns_failed', detail: 'a.example: nxdomain' }, 'dns_nxdomain'],
    [{ reason: 'dns_failed', detail: 'a.example: servfail' }, 'dns_error'],
    [{ reason: 'timeout', detail: '' }, 'timeout'],
    [{ reason: 'tls_error', detail: '' }, 'tls_error'],
    [{ reason: 'connect_error', detail: '' }, 'connect_error'],
    [{ reason: 'response_error', detail: '' }, 'http_error'],
    [{ reason: 'bad_redirect', detail: '' }, 'http_error'],
    [{ reason: 'too_many_redirects', detail: '' }, 'too_many_redirects'],
    [{ reason: 'denylisted', detail: '' }, 'denylisted'],
    [{ reason: 'blocked_address', detail: '' }, 'unsafe_target'],
    [{ reason: 'ip_literal', detail: '' }, 'unsafe_target'],
    [{ reason: 'bad_scheme', detail: '' }, 'unsafe_target'],
    [{ reason: 'bad_port', detail: '' }, 'unsafe_target'],
    [{ reason: 'bad_hostname', detail: '' }, 'unsafe_target'],
  ] as const)('maps %j to %s', (failure, expected) => {
    expect(toFailReason(failure)).toBe(expected);
  });
});
