// Shared setup for the browser tests: a test origin that plays "the website", victim servers
// that must never be reached, and a scan network context with the test policy.
import { createServer, type Server, type Socket } from 'node:net';
import { createNetContext, type NetContext } from '@openhood/netguard';
import { FakeResolver } from '@openhood/netguard/testing';

export interface Victim {
  host: string;
  port: number;
  /** TCP connections accepted. Every SSRF test asserts this is 0. */
  readonly connections: number;
  close(): Promise<void>;
}

/** A plain TCP listener that counts connections and answers nothing. */
export async function startVictim(host: '127.0.0.1' | '::1'): Promise<Victim> {
  let connections = 0;
  const sockets = new Set<Socket>();
  const server: Server = createServer((s) => {
    connections++;
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
    s.destroy();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('victim failed to listen');
  return {
    host,
    port: address.port,
    get connections() {
      return connections;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}

/**
 * Network context for one test scan. `site.example` is the test origin (loopback, allowed by the
 * test policy on that one port only); `evil.example` resolves to private addresses.
 */
export function scanContext(originPort: number, extra: Record<string, string[]> = {}): NetContext {
  return createNetContext({
    resolver: new FakeResolver({
      'site.example': ['127.0.0.1'],
      'evil.example': ['10.0.0.5'],
      'meta.example': ['169.254.169.254'],
      ...extra,
    }),
    testAllow: { address: '127.0.0.1', port: originPort },
    env: { NODE_ENV: 'test' },
  });
}

export const SUFFIX = 'OpenhoodScanner/1.0 (+https://openhood.test/scanner)';

/** Pool settings for tests: sandbox on unless the runner cannot provide one. */
export const SANDBOX = process.env.OPENHOOD_TEST_NO_SANDBOX !== '1';
