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

export interface NetContextOptions {
  resolver: Resolver;
  testAllow?: TestAllow | undefined;
  denylist?: ReadonlySet<string> | undefined;
  userAgent?: string | undefined;
  /** Defaults to process.env. Injected so the production check can be tested. */
  env?: Record<string, string | undefined> | undefined;
}

const DEFAULT_USER_AGENT = 'XRayScanner/1.0';

/** Environment variables that switch on a relaxed policy. They must never exist in production. */
export const RELAXED_POLICY_ENV_VARS = ['XRAY_TEST_POLICY', 'XRAY_BENCH_POLICY'] as const;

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
    this.resolver = options.resolver;
    this.testAllow = options.testAllow;
    this.denylist = options.denylist;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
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
