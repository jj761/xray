import { loadRules } from '@openhood/detect';
import { createNetContext, FakeDnsRecordReader } from '@openhood/netguard';
import { FakeResolver, startOrigin, type Origin } from '@openhood/netguard/testing';
import { CRUX_NO_DATA, cruxMissing } from '@openhood/analyzers';
import { createGeo, loadCdnLists } from '@openhood/geo';
import {
  decodeEvent,
  SecuritySectionSchema,
  SpeedSectionSchema,
  type LighthouseRun,
  type ScanEvent,
  type ScanJob,
  type SecuritySection,
  type SpeedSection,
} from '@openhood/shared';
import { sampleCapture } from '@openhood/shared/testing';
import type { RecordResult } from '../src/record.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { httpRedirectOf, runScan, type ScanDeps, type SpeedDeps } from '../src/scan.js';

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
    // Without a browser the page data is missing, so the section is partial and says why.
    expect(overview()).toMatchObject({ status: 'partial' });
    const data = (overview() as Extract<ScanEvent, { type: 'section' }>).data as {
      page: { missingReason: string };
    };
    expect(data.page.missingReason).toBe('browser_not_run');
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

  it('refuses the scan when OpenhoodScanner is disallowed, without loading the page', async () => {
    robots('User-agent: OpenhoodScanner\nDisallow: /\n');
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

describe('runScan: quick checks and the recording pass in parallel', () => {
  const webp = Buffer.from('RIFF0000WEBPVP8 ');
  const recorded = (over: Partial<Extract<RecordResult, { ok: true }>> = {}): RecordResult => ({
    ok: true,
    capture: sampleCapture(),
    screenshots: { desktop: webp, phone: webp, missingReason: null },
    ...over,
  });
  const sections = () =>
    events.filter((e): e is Extract<ScanEvent, { type: 'section' }> => e.type === 'section');
  const dataOf = (e: Extract<ScanEvent, { type: 'section' }> | undefined) =>
    e?.data as {
      page: { requestCount: number | null; missingReason: string | null };
      screenshots: { desktop: string | null; phone: string | null; missingReason: string | null };
      blockedBySite: { vendor: string } | null;
      http: { status: number };
    };

  it('sends Overview twice when the browser is slower: first with page data pending, then complete', async () => {
    const stored: string[] = [];
    await runScan(
      job(),
      deps({
        record: async () => {
          await new Promise((r) => setTimeout(r, 300));
          return recorded();
        },
        storeScreenshot: async (scanId, name) => {
          stored.push(`${scanId}/${name}`);
        },
      }),
    );
    expect(types()).toEqual([
      'status:intake',
      'status:quick',
      'status:recording',
      'section',
      'section',
      'done',
    ]);
    const [first, last] = sections();
    expect(first?.status).toBe('ok');
    expect(dataOf(first).page.missingReason).toBe('browser_pending');
    expect(last?.status).toBe('ok');
    expect(dataOf(last).page).toMatchObject({ requestCount: 6, missingReason: null });
    expect(dataOf(last).screenshots).toEqual({
      desktop: '/api/scans/abcdefghij/screenshots/desktop.webp',
      phone: '/api/scans/abcdefghij/screenshots/phone.webp',
      missingReason: null,
    });
    expect(stored).toEqual(['abcdefghij/desktop', 'abcdefghij/phone']);
    for (const e of events) expect(decodeEvent(JSON.stringify(e))?.problem).toBeUndefined();
  });

  it('sends Overview once when the browser finishes first', async () => {
    origin.setHandler((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(404);
        res.end();
        return;
      }
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('slow');
      }, 300);
    });
    await runScan(job(), deps({ record: async () => recorded(), storeScreenshot: async () => {} }));
    expect(sections()).toHaveLength(1);
    expect(dataOf(sections()[0]).page.missingReason).toBeNull();
  });

  it('marks Overview partial with the reason when the browser fails', async () => {
    await runScan(job(), deps({ record: async () => ({ ok: false, reason: 'timeout' }) }));
    const last = sections().at(-1);
    expect(last?.status).toBe('partial');
    expect(dataOf(last).page.missingReason).toBe('timeout');
    expect(dataOf(last).http.status).toBe(200); // quick check data is still there
    expect(events.at(-1)?.type).toBe('done');
  });

  it('withholds page data and screenshots when the browser met a bot challenge', async () => {
    const capture = sampleCapture();
    capture.document = {
      ...capture.document,
      status: 403,
      headers: { 'cf-mitigated': 'challenge' },
    };
    await runScan(
      job(),
      deps({ record: async () => recorded({ capture }), storeScreenshot: async () => {} }),
    );
    const last = sections().at(-1);
    expect(last?.status).toBe('partial');
    expect(dataOf(last).blockedBySite?.vendor).toBe('Cloudflare');
    expect(dataOf(last).screenshots.desktop).toBeNull();
  });

  it('reports screenshots as not stored when handing them over fails, and still finishes', async () => {
    await runScan(
      job(),
      deps({
        record: async () => recorded(),
        storeScreenshot: async () => {
          throw new Error('redis down');
        },
      }),
    );
    const last = sections().at(-1);
    expect(dataOf(last).screenshots).toEqual({
      desktop: null,
      phone: null,
      missingReason: 'screenshot_not_stored',
    });
    expect(events.at(-1)?.type).toBe('done');
  });

  it('never starts the browser when robots.txt disallows the scanner', async () => {
    origin.setHandler((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: OpenhoodScanner\nDisallow: /\n');
    });
    let recordCalls = 0;
    await runScan(
      job(),
      deps({
        record: async () => {
          recordCalls++;
          return recorded();
        },
      }),
    );
    expect(events.at(-1)).toEqual({ type: 'error', reason: 'robots_disallowed' });
    expect(recordCalls).toBe(0);
  });

  it('gives the browser the same network context as the quick checks', async () => {
    let seen: unknown;
    await runScan(
      job(),
      deps({
        record: async (_url, ctx) => {
          seen = ctx;
          return recorded();
        },
        storeScreenshot: async () => {},
      }),
    );
    expect((seen as { pinned: Map<string, string> }).pinned.get('site.example')).toBe('127.0.0.1');
  });
});

describe('runScan: the Tech section', () => {
  const rules = {
    ...loadRules([
      {
        id: 'testserver',
        name: 'TestServer',
        category: 'server',
        website: 'https://testserver.example',
        signals: { headers: [{ name: 'server', value: '^testserver' }] },
      },
      {
        id: 'react',
        name: 'React',
        category: 'js-framework',
        website: 'https://react.dev',
        signals: { jsGlobals: [{ path: 'React.version', version: 'value' }] },
      },
      {
        id: 'gworkspace',
        name: 'Google Workspace',
        category: 'email',
        website: 'https://workspace.google.com',
        signals: { dns: [{ type: 'MX', pattern: 'google\\.com' }] },
      },
    ]),
    version: 'v1',
    count: 3,
  };
  const dns = new FakeDnsRecordReader({
    'site.example': [{ type: 'MX', value: '1 aspmx.l.google.com.' }],
  });
  const tech = () =>
    events.find(
      (e): e is Extract<ScanEvent, { type: 'section' }> =>
        e.type === 'section' && e.section === 'tech',
    );
  const ids = () =>
    ((tech()?.data as { technologies: Array<{ id: string }> }).technologies ?? []).map((t) => t.id);

  it('detects from the recorded page and DNS', async () => {
    const capture = sampleCapture();
    capture.document = { ...capture.document, headers: { server: 'testserver' } };
    capture.probe = { globals: { 'React.version': '18.3.1' }, selectors: {} };
    await runScan(
      job(),
      deps({
        record: async () => ({
          ok: true,
          capture,
          screenshots: { desktop: null, phone: null, missingReason: 'x' },
        }),
        tech: { rules, dns },
      }),
    );
    expect(tech()).toMatchObject({
      status: 'ok',
      data: { basis: 'page', missingReason: null, rulesetVersion: 'v1' },
    });
    expect(ids().sort()).toEqual(['gworkspace', 'react', 'testserver']);
    expect(events.at(-1)?.type).toBe('done');
    for (const e of events) expect(decodeEvent(JSON.stringify(e))?.problem).toBeUndefined();
  });

  it('falls back to headers and DNS, marked partial, when the browser fails', async () => {
    await runScan(
      job(),
      deps({ record: async () => ({ ok: false, reason: 'timeout' }), tech: { rules, dns } }),
    );
    expect(tech()).toMatchObject({
      status: 'partial',
      data: { basis: 'headers_only', missingReason: 'timeout' },
    });
    expect(ids().sort()).toEqual(['gworkspace', 'testserver']);
  });

  it('fails the Tech section with the reason when the page could not be fetched', async () => {
    origin.setHandler((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(404);
        res.end();
        return;
      }
      req.socket.destroy();
    });
    await runScan(job(), deps({ tech: { rules, dns } }));
    expect(tech()).toMatchObject({ status: 'failed' });
    expect(tech()?.reason).toBeDefined();
  });

  it('sends no Tech section without rules', async () => {
    await runScan(job(), deps());
    expect(tech()).toBeUndefined();
  });
});

describe('runScan: the Speed section', () => {
  const recordedOk = (capture = sampleCapture()): RecordResult => ({
    ok: true,
    capture,
    screenshots: { desktop: null, phone: null, missingReason: 'not_taken' },
  });
  const run = (score: number): LighthouseRun => ({
    ok: true,
    score,
    metrics: { fcpMs: 900, lcpMs: 1800, tbtMs: 50, cls: 0, speedIndexMs: 1500 },
    opportunities: [],
    durationMs: 12_000,
    lighthouseVersion: '13.8.0',
  });
  const speedEvent = () =>
    events.find(
      (e): e is Extract<ScanEvent, { type: 'section' }> =>
        e.type === 'section' && e.section === 'speed',
    );
  const speedDeps = (over: Partial<SpeedDeps> = {}): SpeedDeps => ({
    runsPerScan: 1,
    lighthouse: async () => ({ kind: 'done', runs: [run(93)] }),
    crux: async () => cruxMissing(CRUX_NO_DATA),
    ...over,
  });

  it('runs Lighthouse on the recorded final URL and sends Speed before done', async () => {
    const asked: Array<[string, string, number]> = [];
    await runScan(
      job(),
      deps({
        record: async () => recordedOk(),
        storeScreenshot: async () => {},
        speed: speedDeps({
          lighthouse: async (scanId, url, runs) => {
            asked.push([scanId, url, runs]);
            return { kind: 'done', runs: [run(93)] };
          },
        }),
      }),
    );
    expect(asked).toEqual([['abcdefghij', 'https://www.example.com/', 1]]);
    // Lighthouse starts before Overview and Tech go out; Speed is the last section.
    expect(types().indexOf('status:lighthouse')).toBeLessThan(
      events.indexOf(overview() as ScanEvent),
    );
    expect(events.at(-2)).toBe(speedEvent());
    expect(events.at(-1)?.type).toBe('done');
    expect(speedEvent()?.status).toBe('ok');
    const data = speedEvent()?.data as SpeedSection;
    expect(SpeedSectionSchema.safeParse(data).success).toBe(true);
    expect(data.grade.grade).toBe('A');
    expect(data.crux.missingReason).toBe(CRUX_NO_DATA);
    for (const event of events) expect(decodeEvent(JSON.stringify(event))?.problem).toBeUndefined();
  });

  it('does not count the wait for Lighthouse against the scan deadline', async () => {
    await runScan(
      job(),
      deps({
        deadlineMs: 1000,
        record: async () => recordedOk(),
        storeScreenshot: async () => {},
        speed: speedDeps({
          lighthouse: async () => {
            await new Promise((r) => setTimeout(r, 1500));
            return { kind: 'done', runs: [run(70)] };
          },
        }),
      }),
    );
    expect(events.at(-1)?.type).toBe('done');
    expect(speedEvent()?.status).toBe('ok');
  });

  it('marks Speed partial with the reason when Lighthouse could not get a slot', async () => {
    await runScan(
      job(),
      deps({
        record: async () => recordedOk(),
        storeScreenshot: async () => {},
        speed: speedDeps({ lighthouse: async () => ({ kind: 'queue_timeout' }) }),
      }),
    );
    const data = speedEvent()?.data as SpeedSection;
    expect(speedEvent()?.status).toBe('partial');
    expect(data.lighthouse.missingReason).toBe('Lighthouse was busy and did not start in time.');
    expect(data.grade.grade).toBeNull();
    expect(data.weight.totalBytes).toBeGreaterThan(0);
  });

  it('runs no Lighthouse for a bot challenge or a failed recording, and fails Speed with the reason', async () => {
    const capture = sampleCapture();
    capture.document = {
      ...capture.document,
      status: 403,
      headers: { 'cf-mitigated': 'challenge' },
    };
    let calls = 0;
    const lighthouse = async () => {
      calls++;
      return { kind: 'done' as const, runs: [run(50)] };
    };
    await runScan(
      job(),
      deps({
        record: async () => recordedOk(capture),
        storeScreenshot: async () => {},
        speed: speedDeps({ lighthouse }),
      }),
    );
    expect(speedEvent()).toMatchObject({ status: 'failed', reason: 'blocked_by_site' });

    events = [];
    await runScan(
      job(),
      deps({
        record: async () => ({ ok: false, reason: 'timeout' }) as RecordResult,
        speed: speedDeps({ lighthouse }),
      }),
    );
    expect(speedEvent()).toMatchObject({ status: 'failed', reason: 'timeout' });
    expect(calls).toBe(0);
    expect(events.at(-1)?.type).toBe('done');
  });

  it('fails Speed with the quick check reason when the page could not be fetched', async () => {
    await runScan({ ...job(), url: 'http://nothere.example/' }, deps({ speed: speedDeps() }));
    expect(speedEvent()).toMatchObject({ status: 'failed', reason: 'dns_nxdomain' });
  });

  it('turns a crash in the Speed sources into a failed section instead of a crashed scan', async () => {
    await runScan(
      job(),
      deps({
        record: async () => recordedOk(),
        storeScreenshot: async () => {},
        speed: speedDeps({ lighthouse: async () => Promise.reject(new Error('redis down')) }),
      }),
    );
    expect(speedEvent()).toMatchObject({ status: 'failed', reason: 'internal_error' });
    expect(events.at(-1)?.type).toBe('done');
  });
});

describe('runScan: the Security section', () => {
  const geo = createGeo(loadCdnLists(), {
    asn: (ip) => (ip === '203.0.113.5' ? { asn: 64500, organization: 'Example Hosting' } : null),
    city: () => ({ city: 'Mumbai', country: 'IN', latitude: 19.07, longitude: 72.88 }),
  });
  const dns = new FakeDnsRecordReader({
    'site.example': [{ type: 'TXT', value: 'v=spf1 -all' }],
    '_dmarc.site.example': [{ type: 'TXT', value: 'v=DMARC1; p=none' }],
  });
  const security = () =>
    events.find(
      (e): e is Extract<ScanEvent, { type: 'section' }> =>
        e.type === 'section' && e.section === 'security',
    );
  const data = () => SecuritySectionSchema.parse(security()?.data) as SecuritySection;

  it('sends headers, email, cookies and the privacy map from the recorded page', async () => {
    const capture = sampleCapture();
    capture.finalUrl = `http://site.example:${origin.port}/page`;
    capture.requests = [
      { ...capture.requests[0]!, url: capture.finalUrl },
      {
        ...capture.requests[0]!,
        url: 'https://static.hotjar.com/c/hotjar.js',
        remoteIp: '203.0.113.5',
      },
      { ...capture.requests[0]!, url: 'https://cdnjs.cloudflare.com/a.js', remoteIp: '104.16.1.1' },
    ];
    await runScan(
      job(),
      deps({
        record: async () => ({
          ok: true,
          capture,
          screenshots: { desktop: null, phone: null, missingReason: 'x' },
        }),
        security: { geo, dns },
      }),
    );
    expect(security()?.status).toBe('ok');
    const s = data();
    expect(s.https).toMatchObject({ pageIsHttps: false, certificate: null, httpRedirect: null });
    expect(s.email.spf).toMatchObject({ status: 'pass', all: '-all' });
    expect(s.email.dmarc).toMatchObject({ status: 'weak', policy: 'none' });
    expect(s.privacyMap.title).toBe(
      'Located 1 of 2 third-party hosts; 1 is served through a CDN whose server location cannot be known.',
    );
    expect(s.grades.privacy).toMatchObject({ grade: 'B', trackers: 1 });
    expect(s.blocked).toEqual({
      count: 3,
      message: "3 requests were blocked by the scanner's safety rules.",
    });
    // Security goes out before done, and every event passes the shared schemas.
    expect(types().slice(-2)).toEqual(['section', 'done']);
    for (const e of events) expect(decodeEvent(JSON.stringify(e))?.problem).toBeUndefined();
  });

  it('fills Overview hosting from the same lookups', async () => {
    await runScan(job(), deps({ security: { geo, dns } }));
    const o = overview() as Extract<ScanEvent, { type: 'section' }>;
    // 127.0.0.1 has no network in the stand-in database.
    expect((o.data as { hosting: { missingReason: string } }).hosting.missingReason).toBe(
      'ip_not_in_database',
    );
  });

  it('is partial, with the reason, when the browser could not load the page', async () => {
    await runScan(
      job(),
      deps({ record: async () => ({ ok: false, reason: 'timeout' }), security: { geo, dns } }),
    );
    expect(security()?.status).toBe('partial');
    expect(data().cookies.missingReason).toBe('The page could not be loaded in the browser.');
    expect(data().grades.privacy.grade).toBeNull();
  });

  it('says the browser did not run when there is no recording stage', async () => {
    await runScan(job(), deps({ security: { geo, dns } }));
    expect(data().thirdParties.missingReason).toBe('The browser did not run.');
  });

  it('fails with the reason when the page could not be fetched', async () => {
    origin.setHandler((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(404);
        res.end();
        return;
      }
      req.socket.destroy();
    });
    await runScan(job(), deps({ security: { geo, dns } }));
    expect(security()).toMatchObject({ status: 'failed' });
  });

  it('sends no Security section without its lookups', async () => {
    await runScan(job(), deps());
    expect(security()).toBeUndefined();
  });
});

describe('httpRedirectOf', () => {
  const ctx = () => deps().makeContext(new Set());

  it('says whether the http:// address redirects, answers, or is not served', async () => {
    const url = `http://site.example:${origin.port}/`;
    expect(await httpRedirectOf(url, ctx())).toBe('no_redirect');
    origin.setHandler((_req, res) => {
      res.writeHead(301, { location: 'https://site.example/' });
      res.end();
    });
    // The HTTPS hop cannot be reached here (no port 443 allowed), so it is not checked.
    expect(await httpRedirectOf(url, ctx())).toBeNull();
    await origin.close();
    expect(await httpRedirectOf(url, ctx())).toBe('not_served');
    origin = await startOrigin();
  });
});
