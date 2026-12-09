import { checkServerIdentity, connect, type PeerCertificate } from 'node:tls';
import { isIP } from 'node:net';
import type { NetContext } from './context.js';
import type { GuardFailure } from './errors.js';
import { resolvePinned } from './pin.js';
import { CONNECT_TIMEOUT_MS } from './connector.js';
import { err, ok, type Result } from './result.js';

export interface TlsInfo {
  /** Address the handshake went to (pinned). */
  ip: string;
  protocol: string | null;
  cipher: string | null;
  alpn: string | null;
  /** True when the chain verifies against the system trust store. */
  chainVerified: boolean;
  /** Why verification failed, when it did (for example "self-signed certificate"). */
  chainError: string | null;
  /** True when the certificate is valid for the hostname we asked for. */
  hostnameMatches: boolean;
  subject: string | null;
  issuer: string | null;
  altNames: string[];
  validFrom: string | null;
  validTo: string | null;
  /** Whole days from now to expiry; negative when expired. */
  daysToExpiry: number | null;
}

const DAY_MS = 86_400_000;

/** Certificate name fields can repeat; the first value is the one we show. */
const first = (v: string | string[] | undefined): string | null =>
  Array.isArray(v) ? (v[0] ?? null) : (v ?? null);

function names(cert: PeerCertificate): string[] {
  return (cert.subjectaltname ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('DNS:'))
    .map((s) => s.slice(4));
}

/**
 * Opens a TLS connection to the pinned address and reports what the server presented
 * (PLAN.md section 12.2). The handshake is allowed to complete even for an invalid
 * certificate, because the report needs to describe the problem, but nothing is ever sent
 * over the connection and it is closed straight away.
 */
export async function tlsInfo(
  hostname: string,
  port: number,
  ctx: NetContext,
  now: number = Date.now(),
): Promise<Result<TlsInfo, GuardFailure>> {
  const pinned = await resolvePinned(hostname, port, ctx);
  if (!pinned.ok) return err(pinned.error);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (r: Result<TlsInfo, GuardFailure>) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(r);
    };

    const socket = connect({
      host: pinned.value.address,
      port,
      servername: isIP(hostname) === 0 ? hostname : undefined,
      ALPNProtocols: ['h2', 'http/1.1'],
      rejectUnauthorized: false,
      timeout: CONNECT_TIMEOUT_MS,
    });
    socket.once('timeout', () =>
      finish(err({ reason: 'timeout', detail: 'TLS handshake timed out' })),
    );
    socket.once('error', (e) => finish(err({ reason: 'tls_error', detail: e.message })));
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate(true);
      const validTo = cert.valid_to ? new Date(cert.valid_to) : null;
      const cipher = socket.getCipher();
      const identityError = cert.subject
        ? checkServerIdentity(hostname, cert)
        : new Error('no certificate');
      finish(
        ok({
          ip: pinned.value.address,
          protocol: socket.getProtocol(),
          cipher: cipher ? cipher.name : null,
          alpn: typeof socket.alpnProtocol === 'string' ? socket.alpnProtocol : null,
          chainVerified: socket.authorized,
          chainError: socket.authorized ? null : String(socket.authorizationError),
          hostnameMatches: identityError === undefined,
          subject: first(cert.subject?.CN),
          issuer: first(cert.issuer?.O) ?? first(cert.issuer?.CN),
          altNames: names(cert),
          validFrom: cert.valid_from ? new Date(cert.valid_from).toISOString() : null,
          validTo: validTo ? validTo.toISOString() : null,
          daysToExpiry: validTo ? Math.floor((validTo.getTime() - now) / DAY_MS) : null,
        }),
      );
    });
  });
}
