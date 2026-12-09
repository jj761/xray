import { DnsError, type Resolver } from '../resolver.js';

/** One answer per call, in order. The last answer repeats for every later call. */
export type Script = Record<string, string[] | string[][]>;

/**
 * Scripted DNS for tests. A value that is an array of arrays is a sequence of answers: the
 * first call gets the first array, the second call the second, and so on. That is how the
 * DNS rebinding test makes a name change its answer between queries.
 */
export class FakeResolver implements Resolver {
  readonly calls = new Map<string, number>();

  constructor(private readonly script: Script) {}

  callsFor(host: string): number {
    return this.calls.get(host) ?? 0;
  }

  resolve(host: string): Promise<string[]> {
    const n = this.callsFor(host);
    this.calls.set(host, n + 1);
    const entry = this.script[host];
    if (entry === undefined) return Promise.reject(new DnsError('nxdomain', host));
    const sequence = Array.isArray(entry[0]) ? (entry as string[][]) : [entry as string[]];
    return Promise.resolve([...(sequence[Math.min(n, sequence.length - 1)] as string[])]);
  }
}
