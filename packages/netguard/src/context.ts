import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import type { Agent } from 'undici';
import { parseScanUrl, type ParseOptions } from './parse-url.js';
import type { Resolver } from './resolver.js';

/**
 * Test policy: one loopback address and port that is treated as if it were public, so tests
 * can run a local origin server. It also lets that one port through the port allowlist.
 */
export interface TestAllow {
  address: string;
  port: number;
}

/**
 * Bench policy (PLAN.md section 13.1): the load test's target farm runs on one private Docker
 * network, and addresses inside it are treated as public on port 80 only. That lets the load
 * test scan synthetic sites through the real pipeline without ever touching a real site.
 * Production refuses it (assertNoRelaxedPolicyInProduction and the constructor below).
 */
export interface BenchAllow {
  /** An IPv4 network in CIDR form, inside a private range and no wider than a /24. */
  network: string;
}

/** The one port the farm serves on. Anything else on the bench network stays blocked. */
export const BENCH_PORT = 80;

const PRIVATE_V4 = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].map((c) =>
  ipaddr.parseCIDR(c),
);

/**
 * Checks a bench network and returns it parsed. Narrow on purpose: a /24 inside a private range
 * can hold the farm, but can never open loopback, link-local (the cloud metadata address) or a
 * wide range that would include the Docker host's own networks.
 */
export function parseBenchNetwork(network: string): [ipaddr.IPv4, number] {
  let parsed: [ipaddr.IPv4 | ipaddr.IPv6, number];
  try {
    parsed = ipaddr.parseCIDR(network);
  } catch {
    throw new Error(`Bench network ${JSON.stringify(network)} is not a CIDR`);
  }
  const [addr, prefix] = parsed;
  if (addr.kind() !== 'ipv4') throw new Error('Bench network must be IPv4');
  if (prefix < 24) throw new Error('Bench network must be a /24 or narrower');
  const v4 = addr as ipaddr.IPv4;
  if (!PRIVATE_V4.some((range) => v4.match(range as [ipaddr.IPv4, number]))) {
    throw new Error('Bench network must be inside 10/8, 172.16/12 or 192.168/16');
  }
  return [v4, prefix];
}

/** Reads the bench policy from OPENHOOD_BENCH_POLICY. Unset or empty means no bench policy. */
export function benchAllowFromEnv(
  env: Record<string, string | undefined> = process.env,
): BenchAllow | undefined {
  const network = env.OPENHOOD_BENCH_POLICY;
  if (network === undefined || network === '') return undefined;
  if (env.NODE_ENV === 'production') {
    throw new Error('The bench policy cannot be used when NODE_ENV is production');
  }
  parseBenchNetwork(network);
  return { network };
}

export interface NetContextOptions {
  resolver: Resolver;
  testAllow?: TestAllow | undefined;
  benchAllow?: BenchAllow | undefined;
  denylist?: ReadonlySet<string> | undefined;
  userAgent?: string | undefined;
  /** Defaults to process.env. Injected so the production check can be tested. */
  env?: Record<string, string | undefined> | undefined;
}

const DEFAULT_USER_AGENT = 'OpenhoodScanner/1.0';

/** Environment variables that switch on a relaxed policy. They must never exist in production. */
export const RELAXED_POLICY_ENV_VARS = ['OPENHOOD_TEST_POLICY', 'OPENHOOD_BENCH_POLICY'] as const;

/**
 * Production must start with the strict policy only. Called by every app on startup.
 * (PLAN.md section 6.8: "Production config with test policy refuses to start".)
 */
export function assertNoRelaxedPolicyInProduction(
  env: Record<string, string | undefined> = process.env,
): void {
  if (env.NODE_ENV !== 'production') return;
  const present = RELAXED_POLICY_ENV_VARS.filter(
    (name) => env[name] !== undefined && env[name] !== '',
  );
  if (present.length > 0) {
    throw new Error(
      `Refusing to start in production with a relaxed network policy: ${present.join(', ')}`,
    );
  }
}

/**
 * One NetContext per scan. It holds everything that must stay consistent for the whole scan:
 * the resolver, the policy, and the one DNS answer per hostname (which is what stops DNS
 * rebinding). Never share a context between scans and never cache answers across scans.
 */
export class NetContext {
  readonly resolver: Resolver;
  readonly testAllow: TestAllow | undefined;
  readonly benchAllow: BenchAllow | undefined;
  private readonly benchRange: [ipaddr.IPv4, number] | undefined;
  readonly denylist: ReadonlySet<string> | undefined;
  readonly userAgent: string;

  /** hostname -> the single DNS answer for this scan (the promise, so concurrent callers share it). */
  readonly answers = new Map<string, Promise<string[]>>();
  /** hostname -> the address we pinned and connected to. */
  readonly pinned = new Map<string, string>();
  /** How many times the resolver was actually called. Used by the rebinding test. */
  resolverCalls = 0;
  /** Lazily created undici dispatcher; see connector.ts. */
  dispatcher: Agent | undefined;

  constructor(options: NetContextOptions) {
    const env = options.env ?? process.env;
    if (options.testAllow && env.NODE_ENV === 'production') {
      throw new Error('A test policy cannot be created when NODE_ENV is production');
    }
    if (options.benchAllow && env.NODE_ENV === 'production') {
      throw new Error('The bench policy cannot be used when NODE_ENV is production');
    }
    this.resolver = options.resolver;
    this.testAllow = options.testAllow;
    this.benchAllow = options.benchAllow;
    this.benchRange = options.benchAllow
      ? parseBenchNetwork(options.benchAllow.network)
      : undefined;
    this.denylist = options.denylist;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  }

  /**
   * True when a relaxed policy lets this exact address and port through: the test origin, or a
   * farm address on port 80 under the bench policy. Every other address goes through
   * isPublicAddress as usual.
   */
  isRelaxedTarget(ip: string, port: number): boolean {
    if (this.testAllow?.address === ip && this.testAllow.port === port) return true;
    if (!this.benchRange || port !== BENCH_PORT || isIP(ip) !== 4) return false;
    return ipaddr.IPv4.parse(ip).match(this.benchRange);
  }

  parseOptions(): ParseOptions {
    return {
      denylist: this.denylist,
      extraAllowedPorts: this.testAllow ? [this.testAllow.port] : undefined,
    };
  }

  parse(input: string) {
    return parseScanUrl(input, this.parseOptions());
  }

  async close(): Promise<void> {
    const d = this.dispatcher;
    this.dispatcher = undefined;
    await d?.close();
  }

  /** Drops every open connection at once. Used when a scan runs out of time. */
  async destroy(): Promise<void> {
    const d = this.dispatcher;
    this.dispatcher = undefined;
    await d?.destroy();
  }
}

export function createNetContext(options: NetContextOptions): NetContext {
  return new NetContext(options);
}
