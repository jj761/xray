import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CRUX_FAILED, CRUX_NO_DATA, CRUX_NOT_CONFIGURED, cruxForGrade } from '@openhood/analyzers';
import { describe, expect, it } from 'vitest';
import { createNetContext } from '@openhood/netguard';
import { FakeResolver, startOrigin } from '@openhood/netguard/testing';
import { CRUX_ENDPOINT, CRUX_FORM_FACTOR, cruxPost, fetchCrux, type CruxPost } from './crux.js';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'crux');
const load = (name: string): unknown => JSON.parse(readFileSync(join(fixtures, name), 'utf8'));

type Reply = { status: number; body?: unknown } | Error;

/** A poster that answers in order and records what was asked. */
function fakePost(...replies: Reply[]): CruxPost & {
  asked: Array<{ url: string; key: string | undefined; body: unknown }>;
} {
  const asked: Array<{ url: string; key: string | undefined; body: unknown }> = [];
  const fn = (async (url, request) => {
    asked.push({ url, key: request.headers['x-goog-api-key'], body: JSON.parse(request.body) });
    const reply = replies.shift();
    if (!reply) throw new Error('unexpected request');
    if (reply instanceof Error) throw reply;
    return { status: reply.status, body: reply.body ?? null };
  }) as CruxPost & { asked: typeof asked };
  fn.asked = asked;
  return fn;
}

describe('fetchCrux', () => {
  it('uses the URL-level record when Google has one', async () => {
    const post = fakePost({ status: 200, body: load('url-record.json') });
    const crux = await fetchCrux('https://www.example.com/#top', { apiKey: 'k', post });
    expect(crux).toEqual({
      level: 'url',
      lcp: { p75: 3120, good: 0.6123, needsImprovement: 0.2209, poor: 0.1668 },
      inp: { p75: 187, good: 0.7712, needsImprovement: 0.1655, poor: 0.0633 },
      cls: { p75: 0.06, good: 0.8512, needsImprovement: 0.0911, poor: 0.0577 },
      fcp: { p75: 1904, good: 0.7034, needsImprovement: 0.1902, poor: 0.1064 },
      ttfb: { p75: 1012, good: 0.6421, needsImprovement: 0.2876, poor: 0.0703 },
      missingReason: null,
    });
    expect(post.asked).toEqual([
      {
        url: CRUX_ENDPOINT,
        key: 'k',
        body: { url: 'https://www.example.com/', formFactor: CRUX_FORM_FACTOR },
      },
    ]);
    expect(cruxForGrade(crux)).toEqual({ lcpMs: 3120, inpMs: 187, cls: 0.06 });
  });

  it('falls back to the origin when the URL has no record, and says which level was used', async () => {
    const post = fakePost(
      { status: 404, body: load('not-found.json') },
      { status: 200, body: load('origin-record.json') },
    );
    const crux = await fetchCrux('https://www.example.com/shop?x=1', { apiKey: 'k', post });
    expect(crux.level).toBe('origin');
    expect(crux.lcp?.p75).toBe(4630);
    expect(crux.inp).toBeNull();
    expect(post.asked[1]?.body).toEqual({
      origin: 'https://www.example.com',
      formFactor: 'PHONE',
    });
    expect(cruxForGrade(crux)).toEqual({ lcpMs: 4630, inpMs: null, cls: 0.02 });
  });

  it('shows the no-data text when neither the URL nor the origin has a record (H3)', async () => {
    const post = fakePost(
      { status: 404, body: load('not-found.json') },
      { status: 404, body: load('not-found.json') },
    );
    const crux = await fetchCrux('https://tiny.example/', { apiKey: 'k', post });
    expect(crux).toEqual({
      level: null,
      lcp: null,
      inp: null,
      cls: null,
      fcp: null,
      ttfb: null,
      missingReason: "Not enough real-user data in Google's Chrome UX Report for this site.",
    });
    expect(crux.missingReason).toBe(CRUX_NO_DATA);
    expect(cruxForGrade(crux)).toBeNull();
  });

  it('treats a record with no usable metric as no data', async () => {
    const post = fakePost(
      {
        status: 200,
        body: { record: { metrics: { round_trip_time: { percentiles: { p75: 90 } } } } },
      },
      { status: 404 },
    );
    expect((await fetchCrux('https://a.example/', { apiKey: 'k', post })).missingReason).toBe(
      CRUX_NO_DATA,
    );
  });

  it('says the data could not be fetched on errors, without asking again', async () => {
    const quota = fakePost({ status: 429 });
    expect(
      (await fetchCrux('https://a.example/', { apiKey: 'k', post: quota })).missingReason,
    ).toBe(CRUX_FAILED);
    expect(quota.asked).toHaveLength(1);

    const down = fakePost(new Error('ECONNRESET'));
    expect((await fetchCrux('https://a.example/', { apiKey: 'k', post: down })).missingReason).toBe(
      CRUX_FAILED,
    );

    const originFails = fakePost({ status: 404 }, { status: 500 });
    expect(
      (await fetchCrux('https://a.example/', { apiKey: 'k', post: originFails })).missingReason,
    ).toBe(CRUX_FAILED);
  });

  it('makes no request without a key, and rejects a bad URL', async () => {
    const post = fakePost();
    expect((await fetchCrux('https://a.example/', { apiKey: undefined, post })).missingReason).toBe(
      CRUX_NOT_CONFIGURED,
    );
    expect((await fetchCrux('not a url', { apiKey: 'k', post })).missingReason).toBe(CRUX_FAILED);
    expect(post.asked).toHaveLength(0);
  });

  it('ignores malformed metrics instead of inventing numbers', async () => {
    const post = fakePost({
      status: 200,
      body: {
        record: {
          metrics: {
            largest_contentful_paint: { percentiles: { p75: 'n/a' } },
            interaction_to_next_paint: { percentiles: {} },
            cumulative_layout_shift: { percentiles: { p75: '0.3' }, histogram: [{ density: 2 }] },
          },
        },
      },
    });
    const crux = await fetchCrux('https://a.example/', { apiKey: 'k', post });
    expect(crux.lcp).toBeNull();
    expect(crux.inp).toBeNull();
    expect(crux.cls).toEqual({ p75: 0.3, good: 1, needsImprovement: 0, poor: 0 });
  });
});

describe('cruxPost', () => {
  it('posts through guardedFetch and parses the JSON answer', async () => {
    let body = '';
    const origin = await startOrigin((req, res) => {
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        res.writeHead(req.url === '/bad' ? 200 : 404, { 'content-type': 'application/json' });
        res.end(req.url === '/bad' ? 'not json' : '{"error":{"code":404}}');
      });
    });
    const ctx = createNetContext({
      resolver: new FakeResolver({ 'crux.example': ['127.0.0.1'] }),
      testAllow: { address: '127.0.0.1', port: origin.port },
      env: { NODE_ENV: 'test' },
    });
    try {
      const post = cruxPost(ctx);
      const base = `http://crux.example:${origin.port}`;
      const res = await post(`${base}/q`, {
        headers: { 'x-goog-api-key': 'k' },
        body: '{"origin":"https://a.example"}',
        timeoutMs: 2000,
      });
      expect(res).toEqual({ status: 404, body: { error: { code: 404 } } });
      expect(body).toBe('{"origin":"https://a.example"}');
      expect(origin.requests[0]?.method).toBe('POST');
      expect(origin.requests[0]?.headers['x-goog-api-key']).toBe('k');
      expect(await post(`${base}/bad`, { headers: {}, body: '{}', timeoutMs: 2000 })).toEqual({
        status: 200,
        body: null,
      });
      // Refused by the network rules: an address that is not public.
      await expect(
        post('http://10.0.0.1/q', { headers: {}, body: '{}', timeoutMs: 2000 }),
      ).rejects.toThrow();
    } finally {
      await ctx.close();
      await origin.close();
    }
  });
});
