import { Resolver as DnsResolver } from 'node:dns/promises';

// DNS records of the scanned site (MX, TXT, NS for the registrable domain; CNAME for the host),
// used by detection rules for mail and DNS providers. These are questions to DNS servers about
// the site, never a connection to the site, so they need no address policy. Answers are data
// from the site's owner and are capped like everything else we store.

export type DnsRecordType = 'MX' | 'TXT' | 'CNAME' | 'NS';

export interface DnsRecordValue {
  type: DnsRecordType;
  value: string;
}

export interface DnsRecordReader {
  /** Records for the page's host and its registrable domain. Never throws. */
  read(host: string, domain: string): Promise<DnsRecordValue[]>;
  /** TXT records at _dmarc.<domain>, the domain's DMARC policy. Never throws. */
  dmarc(domain: string): Promise<string[]>;
}

export const DNS_RECORD_LIMITS = { perType: 20, valueChars: 300 } as const;

const clip = (v: string) => v.slice(0, DNS_RECORD_LIMITS.valueChars);

/** The resolver calls the reader makes. Tests pass a stand-in; normally node:dns is used. */
export type DnsLookups = Pick<
  DnsResolver,
  'resolveMx' | 'resolveTxt' | 'resolveNs' | 'resolveCname'
>;

export class SystemDnsRecordReader implements DnsRecordReader {
  private readonly dns: DnsLookups;

  constructor(options: { servers?: string[]; timeoutMs?: number; resolver?: DnsLookups } = {}) {
    if (options.resolver) {
      this.dns = options.resolver;
      return;
    }
    const dns = new DnsResolver({ timeout: options.timeoutMs ?? 2000, tries: 1 });
    if (options.servers) dns.setServers(options.servers);
    this.dns = dns;
  }

  async read(host: string, domain: string): Promise<DnsRecordValue[]> {
    // A missing record type is normal (no MX, no CNAME), so every failure is just "none".
    const none = () => [] as never[];
    const [mx, txt, ns, cname] = await Promise.all([
      this.dns.resolveMx(domain).catch(none),
      this.dns.resolveTxt(domain).catch(none),
      this.dns.resolveNs(domain).catch(none),
      host === domain ? Promise.resolve([] as string[]) : this.dns.resolveCname(host).catch(none),
    ]);
    const take = <T>(list: T[]) => list.slice(0, DNS_RECORD_LIMITS.perType);
    return [
      ...take([...mx].sort((a, b) => a.priority - b.priority)).map((r) => ({
        type: 'MX' as const,
        value: clip(`${r.priority} ${r.exchange}`),
      })),
      ...take(txt).map((chunks) => ({ type: 'TXT' as const, value: clip(chunks.join('')) })),
      ...take(ns).map((v) => ({ type: 'NS' as const, value: clip(v) })),
      ...take(cname).map((v) => ({ type: 'CNAME' as const, value: clip(v) })),
    ];
  }

  async dmarc(domain: string): Promise<string[]> {
    const txt = await this.dns.resolveTxt(`_dmarc.${domain}`).catch(() => [] as string[][]);
    return txt.slice(0, DNS_RECORD_LIMITS.perType).map((chunks) => clip(chunks.join('')));
  }
}

/** For tests: fixed answers per name. DMARC answers are TXT records under `_dmarc.<domain>`. */
export class FakeDnsRecordReader implements DnsRecordReader {
  constructor(private readonly records: Record<string, DnsRecordValue[]>) {}
  async dmarc(domain: string): Promise<string[]> {
    return (this.records[`_dmarc.${domain}`] ?? []).map((r) => r.value);
  }
  async read(host: string, domain: string): Promise<DnsRecordValue[]> {
    return [
      ...(this.records[domain] ?? []),
      ...(host === domain ? [] : (this.records[host] ?? [])),
    ];
  }
}
