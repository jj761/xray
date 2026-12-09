import { createNetContext } from '@xray/netguard';
import { FakeResolver, startOrigin, type Origin } from '@xray/netguard/testing';
import { decodeEvent, type ScanEvent, type ScanJob } from '@xray/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runScan, type ScanDeps } from '../src/scan.js';

let origin: Origin;
let events: ScanEvent[];

const job = (): ScanJob => ({
  scanId: 'abcdefghij',
  url: `http://site.example:${origin.port}/page`,
  cacheKey: 'k',
});

function deps(overrides: Partial<ScanDeps> = {}, dns: Record<string, string[]> = {}): ScanDeps {
  const resolver = new FakeResolver({
    'site.example': ['127.0.0.1'],
    'meta.example': ['169.254.169.254'],
    ...dns,
  });
  return {
    emit: async (e) => {
      events.push(e);
    },
    makeContext: (denylist) =>
      createNetContext({
        resolver,
        denylist,
        testAllow: { address: '127.0.0.1', port: origin.port },
        env: { NODE_ENV: 'test' },
      }),
    denylist: async () => new Set<string>(),
    deadlineMs: 5000,
    ...overrides,
  };
}

const types = () => events.map((e) => e.type + (e.type === 'status' ? `:${e.stage}` : ''));
const overview = () => events.find((e) => e.type === 'section' && e.section === 'overview');

beforeEach(async () => {
  origin = await startOrigin((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(404);
      res.end();
    } else {
      res.writeHead(200, { 'content-type': 'text/html', server: 'testserver' });
      res.end('<html>hello</html>');
    }
  });
  events = [];
});

afterEach(async () => {
  await origin.close();
});

describe('runScan: a normal page', () => {
  it('emits intake, quick, the overview section and done, in that order', async () => {
    await runScan(job(), deps());
    expect(types()).toEqual(['status:intake', 'status:quick', 'section', 'done']);
    expect(overview()).toMatchObject({ status: 'ok' });
  });

  it('fills the overview from the real response', async () => {
    await runScan(job(), deps());
    const data = (overview() as Extract<ScanEvent, { type: 'section' }>).data as {
      finalUrl: string;
      http: { status: number; server: string; documentBytes: number };
      hosting: { ip: string };
      robots: { checked: boolean };
    };
    expect(data.finalUrl).toBe(`http://site.example:${origin.port}/page`);
    expect(data.http).toMatchObject({ status: 200, server: 'testserver', documentBytes: 18 });
    expect(data.hosting.ip).toBe('127.0.0.1');
    expect(data.robots.checked).toBe(true);
  });

  it('sends only events the API will accept as they are', async () => {
    await runScan(job(), deps());
    for (const event of events) {
      expect(decodeEvent(JSON.stringify(event))?.problem).toBeUndefined();
    }
  });

  it('ends with exactly one terminal event', async () => {
    await runScan(job(), deps());
    expect(events.filter((e) => e.type === 'done' || e.type === 'error')).toHaveLength(1);
  });

  it('makes one request for robots.txt and one for the page, and nothing else', async () => {
    await runScan(job(), deps());
    expect(origin.requests.map((r) => r.url)).toEqual(['/robots.txt', '/page']);
  });

  it('shows a page that answers with an error status as an ok overview with that status', async () => {
    origin.setHandler((req, res) => {
      res.writeHead(req.url === '/robots.txt' ? 404 : 500);
      res.end();
    });
    await runScan(job(), deps());
    const data = (overview() as Extract<ScanEvent, { type: 'section' }>).data as {
      http: { status: number };
    };
    expect(data.http.status).toBe(500);
  });
});

describe('runScan: robots.txt policy', () => {
  const robots = (text: string) =>
    origin.setHandler((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end(text);
      } else {
        res.writeHead(200);
        res.end('page');
      }
    });

  it('refuses the scan when XRayScanner is disallowed, without loading the page', async () => {
    robots('User-agent: XRayScanner\nDisallow: /\n');
    await runScan(job(), deps());
    expect(events.at(-1)).toEqual({ type: 'error', reason: 'robots_disallowed' });
    expect(overview()).toBeUndefined();
    expect(origin.requests.map((r) => r.url)).toEqual(['/robots.txt']);
  });

  it('scans anyway when only the wildcard group disallows, and reports it', async () => {
    robots('User-agent: *\nDisallow: /\n');
    await runScan(job(), deps());
    expect(events.at(-1)?.type).toBe('done');
    const data = (overview() as Extract<ScanEvent, { type: 'section' }>).data as {
      robots: { checked: boolean; wildcardDisallowsPath: boolean };
    };
    expect(data.robots).toEqual({ checked: true, wildcardDisallowsPath: true });
  });

  it('marks robots as not checked when robots.txt gives a server error', async () => {
    origin.setHandler((req, res) => {
      res.writeHead(req.url === '/robots.txt' ? 503 : 200);
      res.end();
    });
    await runScan(job(), deps());
    const data = (overview() as Extract<ScanEvent, { type: 'section' }>).data as {
      robots: { checked: boolean };
    };
    expect(data.robots.checked).toBe(false);
  });
});

describe('runScan: failures end the scan cleanly', () => {
  it('fails the overview with connect_error when nothing is listening, then finishes', async () => {
    const dead = await startOrigin();
    const port = dead.port;
    await dead.close();
    await runScan(
      { ...job(), url: `http://site.example:${port}/` },
      deps({
        makeContext: (denylist) =>
          createNetContext({
            resolver: new FakeResolver({ 'site.example': ['127.0.0.1'] }),
            denylist,
            testAllow: { address: '127.0.0.1', port },
            env: { NODE_ENV: 'test' },
          }),
      }),
    );
    expect(overview()).toMatchObject({ status: 'failed', reason: 'connect_error' });
    expect(events.at(-1)?.type).toBe('done');
  });

  it('fails the overview with dns_nxdomain for an unknown name', async () => {
    await runScan({ ...job(), url: 'https://nope.example/' }, deps());
    expect(overview()).toMatchObject({ status: 'failed', reason: 'dns_nxdomain' });
  });

  it('fails the overview with unsafe_target for a name that resolves to a private address', async () => {
    await runScan({ ...job(), url: 'https://meta.example/' }, deps());
    expect(overview()).toMatchObject({ status: 'failed', reason: 'unsafe_target' });
  });

  it('fails the overview with unsafe_target when the page redirects to the metadata address', async () => {
    origin.setHandler((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(404);
      } else {
        res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      }
      res.end();
    });
    await runScan(job(), deps());
    expect(overview()).toMatchObject({ status: 'failed', reason: 'unsafe_target' });
    expect(events.at(-1)?.type).toBe('done');
  });

  it('fails the overview with too_many_redirects for a redirect loop', async () => {
    origin.setHandler((req, res) => {
      if (req.url === '/robots.txt') res.writeHead(404);
      else res.writeHead(302, { location: `/loop${Math.random()}` });
      res.end();
    });
    await runScan(job(), deps());
    expect(overview()).toMatchObject({ status: 'failed', reason: 'too_many_redirects' });
  });

  it('refuses a denylisted domain at intake', async () => {
    await runScan(job(), deps({ denylist: async () => new Set(['site.example']) }));
    expect(events.at(-1)).toEqual({ type: 'error', reason: 'denylisted' });
    expect(origin.requests).toHaveLength(0);
  });

  it('refuses a URL that fails intake', async () => {
    await runScan({ ...job(), url: 'file:///etc/passwd' }, deps());
    expect(events.at(-1)).toEqual({ type: 'error', reason: 'unsafe_target' });
  });

  it('ends with a timeout error when the deadline passes and leaves no open connection', async () => {
    origin.setHandler((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(404);
        res.end();
      }
      // the page never answers
    });
    const started = Date.now();
    await runScan(job(), deps({ deadlineMs: 400 }));
    expect(events.at(-1)).toEqual({ type: 'error', reason: 'timeout' });
    expect(Date.now() - started).toBeLessThan(3000);
    await new Promise((r) => setTimeout(r, 100));
    expect(origin.open).toBe(0);
  });

  it('ends with internal_error when the emitter itself fails once, without throwing', async () => {
    let calls = 0;
    await runScan(
      job(),
      deps({
        emit: async (e) => {
          calls++;
          if (calls === 2) throw new Error('redis down');
          events.push(e);
        },
      }),
    );
    expect(events.at(-1)).toEqual({ type: 'error', reason: 'internal_error' });
  });
});
