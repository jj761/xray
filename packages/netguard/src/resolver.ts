import { Resolver as DnsResolver } from 'node:dns/promises';

export type DnsErrorCode = 'nxdomain' | 'timeout' | 'servfail';

export class DnsError extends Error {
  readonly code: DnsErrorCode;
  constructor(code: DnsErrorCode, host: string) {
    super(`DNS ${code} for ${host}`);
    this.name = 'DnsError';
    this.code = code;
  }
}

/**
 * Name resolution behind an interface so tests can inject a scripted resolver.
 * Returns every A and AAAA address. Throws DnsError when there are none.
 */
export interface Resolver {
  resolve(host: string): Promise<string[]>;
}

/**
 * Real resolver. It asks DNS servers directly and never reads the hosts file, so a name
 * cannot be steered by local configuration.
 */
export class SystemResolver implements Resolver {
  private readonly dns: DnsResolver;

  constructor(options: { servers?: string[]; timeoutMs?: number } = {}) {
    this.dns = new DnsResolver({ timeout: options.timeoutMs ?? 3000, tries: 2 });
    if (options.servers) this.dns.setServers(options.servers);
  }

  async resolve(host: string): Promise<string[]> {
    const [a, aaaa] = await Promise.allSettled([this.dns.resolve4(host), this.dns.resolve6(host)]);
    const addresses = [
      ...(a.status === 'fulfilled' ? a.value : []),
      ...(aaaa.status === 'fulfilled' ? aaaa.value : []),
    ];
    if (addresses.length > 0) return addresses;

    const codes = [a, aaaa].flatMap((r) =>
      r.status === 'rejected' ? [String((r.reason as { code?: string }).code)] : [],
    );
    if (codes.some((c) => c === 'ETIMEOUT')) throw new DnsError('timeout', host);
    if (codes.every((c) => c === 'ENOTFOUND' || c === 'ENODATA'))
      throw new DnsError('nxdomain', host);
    throw new DnsError('servfail', host);
  }
}
