import { beforeEach, describe, expect, it, vi } from 'vitest';

// Replace Node's DNS client so no test ever touches the network.
const resolve4 = vi.fn();
const resolve6 = vi.fn();
const setServers = vi.fn();
vi.mock('node:dns/promises', () => ({
  Resolver: class {
    resolve4 = resolve4;
    resolve6 = resolve6;
    setServers = setServers;
  },
}));

const { DnsError, SystemResolver } = await import('./resolver.js');

const dnsFailure = (code: string) => Object.assign(new Error(code), { code });

beforeEach(() => {
  resolve4.mockReset();
  resolve6.mockReset();
  setServers.mockReset();
});

describe('SystemResolver', () => {
  it('returns A and AAAA answers together', async () => {
    resolve4.mockResolvedValue(['93.184.216.34']);
    resolve6.mockResolvedValue(['2606:4700::1']);
    await expect(new SystemResolver().resolve('example.com')).resolves.toEqual([
      '93.184.216.34',
      '2606:4700::1',
    ]);
  });

  it('succeeds when only one family has records', async () => {
    resolve4.mockResolvedValue(['93.184.216.34']);
    resolve6.mockRejectedValue(dnsFailure('ENODATA'));
    await expect(new SystemResolver().resolve('example.com')).resolves.toEqual(['93.184.216.34']);
  });

  it('reports nxdomain when both lookups say the name does not exist', async () => {
    resolve4.mockRejectedValue(dnsFailure('ENOTFOUND'));
    resolve6.mockRejectedValue(dnsFailure('ENODATA'));
    const error = await new SystemResolver().resolve('nope.example').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DnsError);
    expect((error as InstanceType<typeof DnsError>).code).toBe('nxdomain');
  });

  it('reports a timeout when either lookup times out', async () => {
    resolve4.mockRejectedValue(dnsFailure('ETIMEOUT'));
    resolve6.mockRejectedValue(dnsFailure('ENODATA'));
    const error = await new SystemResolver().resolve('slow.example').catch((e: unknown) => e);
    expect((error as InstanceType<typeof DnsError>).code).toBe('timeout');
  });

  it('reports servfail for any other failure', async () => {
    resolve4.mockRejectedValue(dnsFailure('ESERVFAIL'));
    resolve6.mockRejectedValue(dnsFailure('ENODATA'));
    const error = await new SystemResolver().resolve('broken.example').catch((e: unknown) => e);
    expect((error as InstanceType<typeof DnsError>).code).toBe('servfail');
  });

  it('uses the DNS servers it is given', () => {
    new SystemResolver({ servers: ['1.1.1.1'] });
    expect(setServers).toHaveBeenCalledWith(['1.1.1.1']);
  });
});
