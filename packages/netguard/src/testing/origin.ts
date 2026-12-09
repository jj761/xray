import { createServer, type IncomingMessage, type RequestListener, type Server } from 'node:http';
import type { Socket } from 'node:net';

export interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
}

export interface Origin {
  port: number;
  /** TCP connections accepted. A "must not be reached" server asserts this stays 0. */
  readonly connections: number;
  /** TCP connections currently open. Used to prove nothing is left dangling. */
  readonly open: number;
  readonly requests: RecordedRequest[];
  setHandler(handler: RequestListener): void;
  close(): Promise<void>;
}

/** A local HTTP server on 127.0.0.1 that counts connections and records requests. */
export async function startOrigin(initial?: RequestListener): Promise<Origin> {
  let handler: RequestListener =
    initial ??
    ((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
  const requests: RecordedRequest[] = [];
  const sockets = new Set<Socket>();
  let connections = 0;

  const server: Server = createServer((req, res) => {
    requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
    handler(req, res);
  });
  server.on('connection', (socket) => {
    connections++;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('origin failed to listen');

  return {
    port: address.port,
    get connections() {
      return connections;
    },
    get open() {
      return sockets.size;
    },
    requests,
    setHandler(next) {
      handler = next;
    },
    close() {
      for (const s of sockets) s.destroy();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
