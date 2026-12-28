import { describe, expect, it } from 'vitest';
import { benchAllowFromEnv, createNetContext, parseBenchNetwork } from './context.js';
import { resolvePinned } from './pin.js';
import type { Resolver } from './resolver.js';
import { FakeResolver } from './testing/fake-resolver.js';

const ctxFor = (script: ConstructorParameters<typeof FakeResolver>[0]) => {
  const resolver = new FakeResolver(script);
  return { resolver, ctx: createNetContext({ resolver, env: { NODE_ENV: 'test' } }) };
};

describe('resolvePinned', () => {
  it('pins the one public address', async () => {
    const { ctx } = ctxFor({ 'a.example': ['93.184.216.34'] });
    const r = await resolvePinned('a.example', 443, ctx);
    expect(r).toEqual({
      ok: true,
      value: { host: 'a.example', address: '93.184.216.34', family: 4, answers: ['93.184.216.34'] },
    });
    expect(ctx.pinned.get('a.example')).toBe('93.184.216.34');
  });

  it('prefers IPv4 when both families are public', async () => {
    const { ctx } = ctxFor({ 'a.example': ['2606:4700::1', '93.184.216.34'] });
    const r = await resolvePinned('a.example', 443, ctx);
    expect(r.ok && r.value.address).toBe('93.184.216.34');
  });

  it('uses IPv6 when it is the only family', async () => {
    const { ctx } = ctxFor({ 'a.example': ['2606:4700::1'] });
    const r = await resolvePinned('a.example', 443, ctx);
    expect(r.ok && [r.value.address, r.value.family]).toEqual(['2606:4700::1', 6]);
  });

  it('checks an IP literal against the policy without asking DNS', async () => {
    const { ctx, resolver } = ctxFor({});
    const bad = await resolvePinned('169.254.169.254', 80, ctx);
    const good = await resolvePinned('93.184.216.34', 80, ctx);
    const v6 = await resolvePinned('[2606:4700::1]', 80, ctx);
    expect(bad.ok).toBe(false);
    expect(good.ok).toBe(true);
    expect(v6.ok).toBe(true);
    expect(resolver.calls.size).toBe(0);
  });

  it('is case insensitive about the hostname', async () => {
    const { ctx, resolver } = ctxFor({ 'a.example': ['93.184.216.34'] });
    await resolvePinned('A.Example', 443, ctx);
    await resolvePinned('a.example', 443, ctx);
    expect(resolver.callsFor('a.example')).toBe(1);
  });

  it('reports no addresses as a DNS failure', async () => {
    const { ctx } = ctxFor({ 'a.example': [] });
    const r = await resolvePinned('a.example', 443, ctx);
    expect(r).toMatchObject({ ok: false, error: { reason: 'dns_failed' } });
  });

  it('reports a DNS error code in the detail and caches the failure for the scan', async () => {
    const { ctx, resolver } = ctxFor({});
    const first = await resolvePinned('gone.example', 443, ctx);
    const second = await resolvePinned('gone.example', 443, ctx);
    expect(first).toMatchObject({ ok: false, error: { reason: 'dns_failed' } });
    expect(!first.ok && first.error.detail).toContain('nxdomain');
    expect(second.ok).toBe(false);
    expect(resolver.callsFor('gone.example')).toBe(1);
  });

  it('treats an unexpected resolver error as servfail', async () => {
    const broken: Resolver = { resolve: () => Promise.reject(new Error('boom')) };
    const ctx = createNetContext({ resolver: broken, env: { NODE_ENV: 'test' } });
    const r = await resolvePinned('a.example', 443, ctx);
    expect(!r.ok && r.error.detail).toContain('servfail');
  });

  it('allows the test address only on the exact test port', async () => {
    const resolver = new FakeResolver({ 'local.example': ['127.0.0.1'] });
    const ctx = createNetContext({
      resolver,
      testAllow: { address: '127.0.0.1', port: 5555 },
      env: { NODE_ENV: 'test' },
    });
    expect((await resolvePinned('local.example', 5555, ctx)).ok).toBe(true);
    expect((await resolvePinned('local.example', 5556, ctx)).ok).toBe(false);
    expect(ctx.parseOptions().extraAllowedPorts).toEqual([5555]);
  });

  it('lets the bench network through on port 80 only, and nothing outside it', async () => {
    const resolver = new FakeResolver({
      'light.farm.test': ['172.31.250.10'],
      'next.farm.test': ['172.31.251.10'],
      'redis.farm.test': ['172.31.250.20'],
      'loop.farm.test': ['127.0.0.1'],
    });
    const ctx = createNetContext({
      resolver,
      benchAllow: { network: '172.31.250.0/24' },
      env: { NODE_ENV: 'test' },
    });
    expect((await resolvePinned('light.farm.test', 80, ctx)).ok).toBe(true);
    // Another service on the same network, on its own port: still blocked.
    expect((await resolvePinned('redis.farm.test', 6379, ctx)).ok).toBe(false);
    expect((await resolvePinned('light.farm.test', 443, ctx)).ok).toBe(false);
    expect((await resolvePinned('next.farm.test', 80, ctx)).ok).toBe(false);
    expect((await resolvePinned('loop.farm.test', 80, ctx)).ok).toBe(false);
  });

  it('accepts only a narrow private IPv4 network as the bench network', () => {
    expect(parseBenchNetwork('172.31.250.0/24')[1]).toBe(24);
    expect(() => parseBenchNetwork('172.16.0.0/12')).toThrow(/24/);
    expect(() => parseBenchNetwork('127.0.0.0/24')).toThrow(/inside/);
    expect(() => parseBenchNetwork('169.254.169.0/24')).toThrow(/inside/);
    expect(() => parseBenchNetwork('93.184.216.0/24')).toThrow(/inside/);
    expect(() => parseBenchNetwork('fd00::/120')).toThrow(/IPv4/);
    expect(() => parseBenchNetwork('farm')).toThrow(/CIDR/);
  });

  it('reads the bench network from the environment only when it is set', () => {
    expect(benchAllowFromEnv({ NODE_ENV: 'development' })).toBeUndefined();
    expect(
      benchAllowFromEnv({ NODE_ENV: 'development', OPENHOOD_BENCH_POLICY: '' }),
    ).toBeUndefined();
    expect(
      benchAllowFromEnv({ NODE_ENV: 'development', OPENHOOD_BENCH_POLICY: '10.9.8.0/24' }),
    ).toEqual({ network: '10.9.8.0/24' });
  });

  it('keeps one answer per name, so a changed DNS answer is never seen', async () => {
    const { ctx, resolver } = ctxFor({ 'a.example': [['93.184.216.34'], ['10.0.0.1']] });
    await resolvePinned('a.example', 443, ctx);
    const again = await resolvePinned('a.example', 443, ctx);
    expect(again.ok && again.value.address).toBe('93.184.216.34');
    expect(resolver.callsFor('a.example')).toBe(1);
  });
});
