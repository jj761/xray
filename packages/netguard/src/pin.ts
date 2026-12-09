import { isIP } from 'node:net';
import type { NetContext } from './context.js';
import type { GuardFailure } from './errors.js';
import { isPublicAddress } from './ip-policy.js';
import { DnsError } from './resolver.js';
import { err, ok, type Result } from './result.js';

export interface Pinned {
  host: string;
  /** The one address the connection will be opened to. */
  address: string;
  family: 4 | 6;
  /** Every address DNS returned for this name (all of them passed the policy). */
  answers: string[];
}

const stripBrackets = (host: string) =>
  host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;

/**
 * Resolves a hostname once, checks every answer against the IP policy and picks one address
 * (PLAN.md section 6.3).
 *
 * - If ANY answer is non-public the whole name is refused: a name that points at both a public
 *   and a private address is treated as hostile.
 * - The answer is cached for the scan, so a later DNS change (rebinding) is never seen.
 * - The caller connects to the returned address, never to the hostname again.
 */
export async function resolvePinned(
  rawHost: string,
  port: number,
  ctx: NetContext,
): Promise<Result<Pinned, GuardFailure>> {
  const host = stripBrackets(rawHost.toLowerCase());

  let answers: string[];
  if (isIP(host) !== 0) {
    // An IP literal needs no lookup, but it must still pass the policy below.
    answers = [host];
  } else {
    let pending = ctx.answers.get(host);
    if (!pending) {
      ctx.resolverCalls++;
      pending = ctx.resolver.resolve(host);
      ctx.answers.set(host, pending);
    }
    try {
      answers = await pending;
    } catch (error) {
      const code = error instanceof DnsError ? error.code : 'servfail';
      return err({ reason: 'dns_failed', detail: `${host}: ${code}` });
    }
  }
  if (answers.length === 0) return err({ reason: 'dns_failed', detail: `${host}: no addresses` });

  for (const ip of answers) {
    const isTestTarget = ctx.testAllow?.address === ip && ctx.testAllow.port === port;
    if (isTestTarget) continue;
    const verdict = isPublicAddress(ip);
    if (!verdict.ok) {
      return err({ reason: 'blocked_address', detail: `${host} -> ${verdict.reason}` });
    }
  }

  // Prefer IPv4: it is the more widely routable choice from the scanner's network.
  const address = answers.find((a) => isIP(a) === 4) ?? (answers[0] as string);
  ctx.pinned.set(host, address);
  return ok({ host, address, family: isIP(address) === 6 ? 6 : 4, answers });
}
