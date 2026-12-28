// The SSRF suite for the Node connector (PLAN.md section 6.8). Every attack in the table is
// a named test. docs/security.md maps each defense to the group names used here.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertNoRelaxedPolicyInProduction,
  benchAllowFromEnv,
  createNetContext,
  guardedFetch,
  parseScanUrl,
  resolvePinned,
  type NetContext,
} from '../src/index.js';
import { FakeResolver, startOrigin, type Origin } from '../src/testing/index.js';

let origin: Origin;
let canary: Origin; // stands in for Redis or any internal service: it must never be reached
let resolver: FakeResolver;
let ctx: NetContext;

const site = () => `http://site.example:${origin.port}`;

function newContext(r: FakeResolver): NetContext {
  // The test policy marks 127.0.0.1 and the origin's port as "pretend public".
  return createNetContext({
    resolver: r,
    testAllow: { address: '127.0.0.1', port: origin.port },
    env: { NODE_ENV: 'test' },
  });
}

beforeEach(async () => {
  origin = await startOrigin();
  canary = await startOrigin();
  resolver = new FakeResolver({
    'site.example': ['127.0.0.1'],
    'meta.example': ['169.254.169.254'],
    'loop.example': ['127.0.0.1'],
    'mixed-a.example': ['93.184.216.34', '10.0.0.5'],
    'mixed-b.example': ['10.0.0.5', '93.184.216.34'],
    'v6meta.example': ['fd00:ec2::254'],
    'mapped.example': ['::ffff:169.254.169.254'],
    'rebind.example': [['127.0.0.1'], ['169.254.169.254']],
  });
  ctx = newContext(resolver);
});

afterEach(async () => {
  await ctx.close();
  await origin.close();
  await canary.close();
});

describe('SSRF: intake rejects hostile URLs', () => {
  it.each([
    'http://localhost',
    'http://LOCALHOST.',
    'http://foo.localhost',
    'http://127.1',
    'http://0.0.0.0',
  ])('rejects %s at intake', (url) => {
    expect(parseScanUrl(url).ok).toBe(false);
  });

  it.each(['http://2130706433', 'http://0x7f000001', 'http://0177.0.0.1', 'http://0x7f.1'])(
    'rejects encoded loopback %s at intake',
    (url) => {
      expect(parseScanUrl(url).ok).toBe(false);
    },
  );

  it.each(['http://[::1]', 'http://[::ffff:127.0.0.1]', 'http://[64:ff9b::a9fe:a9fe]'])(
    'rejects IPv6 form %s at intake',
    (url) => {
      expect(parseScanUrl(url).ok).toBe(false);
    },
  );

  it.each([
    'file:///etc/passwd',
    'gopher://127.0.0.1:6379/_PING',
    'ftp://example.com/',
    'data:text/html,hi',
    'javascript:alert(1)',
  ])('rejects non-http scheme %s at intake', (url) => {
    expect(parseScanUrl(url).ok).toBe(false);
  });

  it('rejects credentials, port 6379 and port 22 at intake', () => {
    expect(parseScanUrl('https://u:p@example.com/').ok).toBe(false);
    expect(parseScanUrl('https://example.com:6379/').ok).toBe(false);
    expect(parseScanUrl('https://example.com:22/').ok).toBe(false);
  });

  it('does not contact anything when intake rejects a URL', async () => {
    const r = await guardedFetch(`http://127.0.0.1:${canary.port}/`, ctx);
    expect(r.ok).toBe(false);
    expect(canary.connections).toBe(0);
  });
});

describe('SSRF: resolution is checked and pinned', () => {
  it('blocks a name that resolves to the cloud metadata address', async () => {
    const r = await guardedFetch('https://meta.example/', ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.reason).toBe('blocked_address');
  });

  it('blocks a name that resolves to IPv6 metadata and to a mapped metadata address', async () => {
    for (const host of ['v6meta.example', 'mapped.example']) {
      const r = await resolvePinned(host, 443, ctx);
      expect(r.ok, host).toBe(false);
    }
  });

  it.each(['mixed-a.example', 'mixed-b.example'])(
    'blocks %s, which resolves to one public and one private address',
    async (host) => {
      const r = await resolvePinned(host, 443, ctx);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.reason).toBe('blocked_address');
    },
  );

  it('defeats DNS rebinding: the connection goes to the first answer and DNS is asked once', async () => {
    const first = await guardedFetch(`http://rebind.example:${origin.port}/a`, ctx);
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.value.chain[0]?.ip).toBe('127.0.0.1');
    expect(origin.requests).toHaveLength(1);

    // Same scan, same name, a later request: the cached answer is used, the private answer
    // that DNS would now give is never seen.
    const second = await guardedFetch(`http://rebind.example:${origin.port}/b`, ctx);
    expect(second.ok).toBe(true);
    expect(origin.requests).toHaveLength(2);
    expect(resolver.callsFor('rebind.example')).toBe(1);
  });

  it('applies the policy to the changed answer in a fresh scan', async () => {
    // An earlier scan already used the first answer. The scripted resolver now answers with the
    // private address, as a rebinding attacker would after the first lookup.
    await resolver.resolve('rebind.example');
    const fresh = newContext(resolver);
    const r = await guardedFetch(`http://rebind.example:${origin.port}/`, fresh);
    await fresh.close();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.reason).toBe('blocked_address');
    expect(origin.requests).toHaveLength(0);
  });

  it('refuses an unknown name as a DNS failure', async () => {
    const r = await guardedFetch('https://nope.example/', ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.reason).toBe('dns_failed');
  });
});

describe('SSRF: redirects are re-checked at every hop', () => {
  const redirectTo = (status: number, location: string) => {
    origin.setHandler((_req, res) => {
      res.writeHead(status, { location });
      res.end();
    });
  };

  it.each([301, 302, 307, 308])('blocks a %i redirect to the metadata address', async (status) => {
    redirectTo(status, 'http://169.254.169.254/latest/meta-data/');
    const r = await guardedFetch(`${site()}/`, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.reason).toBe('ip_literal');
      expect(r.error.chain[0]).toMatchObject({ status, blocked: 'ip_literal' });
    }
  });

  it('blocks a redirect to loopback on an internal port and never connects', async () => {
    redirectTo(302, `http://127.0.0.1:${canary.port}/`);
    const r = await guardedFetch(`${site()}/`, ctx);
    expect(r.ok).toBe(false);
    expect(canary.connections).toBe(0);
  });

  it('blocks a redirect to a Redis style port on a real name', async () => {
    redirectTo(302, 'http://site.example:6379/');
    const r = await guardedFetch(`${site()}/`, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.reason).toBe('bad_port');
  });

  it.each(['file:///etc/passwd', 'gopher://127.0.0.1:6379/_PING', 'ftp://example.com/x'])(
    'blocks a redirect to %s',
    async (location) => {
      redirectTo(302, location);
      const r = await guardedFetch(`${site()}/`, ctx);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.reason).toBe('bad_scheme');
    },
  );

  it.each(['http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:a9fe:a9fe]/'])(
    'blocks a redirect to the IP literal %s',
    async (location) => {
      redirectTo(301, location);
      const r = await guardedFetch(`${site()}/`, ctx);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(['ip_literal', 'invalid_url']).toContain(r.error.reason);
    },
  );

  it('blocks a redirect to a name that resolves to the metadata address', async () => {
    redirectTo(302, 'https://meta.example/latest/meta-data/');
    const r = await guardedFetch(`${site()}/`, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.reason).toBe('blocked_address');
      expect(r.error.chain).toHaveLength(2);
    }
  });

  it('stops a chain of 6 redirects at 5 with too_many_redirects', async () => {
    origin.setHandler((req, res) => {
      const n = Number(/\/hop\/(\d+)/.exec(req.url ?? '')?.[1] ?? 0);
      res.writeHead(302, { location: `/hop/${n + 1}` });
      res.end();
    });
    const r = await guardedFetch(`${site()}/hop/0`, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.reason).toBe('too_many_redirects');
      expect(r.error.chain).toHaveLength(6);
    }
    expect(origin.requests).toHaveLength(6);
  });

  it('follows a safe redirect and records the chain with the pinned address of each hop', async () => {
    origin.setHandler((req, res) => {
      if (req.url === '/start') {
        res.writeHead(301, { location: '/end' });
        res.end();
      } else {
        res.writeHead(200);
        res.end('done');
      }
    });
    const r = await guardedFetch(`${site()}/start`, ctx);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.body.toString()).toBe('done');
      expect(r.value.finalUrl).toBe(`${site()}/end`);
      expect(r.value.chain.map((h) => [h.status, h.ip])).toEqual([
        [301, '127.0.0.1'],
        [200, '127.0.0.1'],
      ]);
    }
  });
});

describe('SSRF: production refuses the test policy', () => {
  it('refuses to create a test policy when NODE_ENV is production', () => {
    expect(() =>
      createNetContext({
        resolver,
        testAllow: { address: '127.0.0.1', port: 1234 },
        env: { NODE_ENV: 'production' },
      }),
    ).toThrow(/production/);
  });

  it('refuses to start in production when a relaxed policy variable is set', () => {
    expect(() =>
      assertNoRelaxedPolicyInProduction({ NODE_ENV: 'production', OPENHOOD_TEST_POLICY: '1' }),
    ).toThrow();
    expect(() =>
      assertNoRelaxedPolicyInProduction({ NODE_ENV: 'production', OPENHOOD_BENCH_POLICY: '1' }),
    ).toThrow();
  });

  it('refuses the bench policy in production, from the environment or passed directly', () => {
    expect(() =>
      benchAllowFromEnv({ NODE_ENV: 'production', OPENHOOD_BENCH_POLICY: '172.31.250.0/24' }),
    ).toThrow(/production/);
    expect(() =>
      createNetContext({
        resolver,
        benchAllow: { network: '172.31.250.0/24' },
        env: { NODE_ENV: 'production' },
      }),
    ).toThrow(/production/);
  });

  it('starts in production with no relaxed policy and allows them outside production', () => {
    expect(() => assertNoRelaxedPolicyInProduction({ NODE_ENV: 'production' })).not.toThrow();
    expect(() =>
      assertNoRelaxedPolicyInProduction({ NODE_ENV: 'test', OPENHOOD_TEST_POLICY: '1' }),
    ).not.toThrow();
  });
});
