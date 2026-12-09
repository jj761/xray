import { describe, expect, it } from 'vitest';
import { createNetContext } from './context.js';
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

  it('keeps one answer per name, so a changed DNS answer is never seen', async () => {
    const { ctx, resolver } = ctxFor({ 'a.example': [['93.184.216.34'], ['10.0.0.1']] });
    await resolvePinned('a.example', 443, ctx);
    const again = await resolvePinned('a.example', 443, ctx);
    expect(again.ok && again.value.address).toBe('93.184.216.34');
    expect(resolver.callsFor('a.example')).toBe(1);
  });
});
