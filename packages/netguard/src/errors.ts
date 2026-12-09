import type { RejectReason } from './parse-url.js';

/** Why a guarded outbound request did not happen or did not finish. */
export type GuardReason =
  | RejectReason
  | 'dns_failed'
  | 'blocked_address'
  | 'too_many_redirects'
  | 'bad_redirect'
  | 'timeout'
  | 'connect_error'
  | 'tls_error'
  | 'response_error';

export interface GuardFailure {
  reason: GuardReason;
  /** Human readable detail for logs. Never shown to users verbatim. */
  detail: string;
}

/** Thrown inside the undici connector so the failure survives undici's error wrapping. */
export class GuardError extends Error {
  readonly failure: GuardFailure;
  constructor(failure: GuardFailure) {
    super(`${failure.reason}: ${failure.detail}`);
    this.name = 'GuardError';
    this.failure = failure;
  }
}

/** Finds a GuardError in an error or its cause chain. */
export function findGuardError(error: unknown): GuardError | undefined {
  let cur: unknown = error;
  for (let i = 0; i < 5 && cur instanceof Error; i++) {
    if (cur instanceof GuardError) return cur;
    cur = cur.cause;
  }
  return undefined;
}
