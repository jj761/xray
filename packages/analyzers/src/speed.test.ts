import { SpeedSectionSchema } from '@openhood/shared';
import { sampleCapture, sampleRequest } from '@openhood/shared/testing';
import { describe, expect, it } from 'vitest';
import { partyOf, speedFromCapture, WATERFALL_ROWS, weightType } from './speed.js';

describe('weightType', () => {
  it.each([
    ['Document', 'document'],
    ['Script', 'script'],
    ['Stylesheet', 'style'],
    ['Image', 'image'],
    ['Font', 'font'],
    ['Media', 'media'],
    ['XHR', 'other'],
    ['Fetch', 'other'],
  ])('%s -> %s', (chrome, bucket) => {
    expect(weightType(chrome)).toBe(bucket);
  });
});

describe('partyOf', () => {
  it('counts the page domain and its subdomains as first party', () => {
    const party = partyOf('https://www.example.com/');
    expect(party('https://static.example.com/a.js')).toBe('first');
    expect(party('https://cdn.other.net/a.js')).toBe('third');
    expect(party('data:image/png;base64,AA')).toBeNull();
  });

  it('counts other domains of the same company as first party', () => {
    // YouTube serves its images from ytimg.com; third-party-web groups both under one entity.
    const party = partyOf('https://www.youtube.com/');
    expect(party('https://i.ytimg.com/vi/x/hq.jpg')).toBe('first');
    expect(party('https://www.googletagmanager.com/gtm.js')).toBe('third');
  });
});

describe('speedFromCapture', () => {
  const parts = speedFromCapture(sampleCapture());

  it('adds up page weight by type and party, leaving out non-http requests', () => {
    expect(parts.weight).toEqual({
      totalBytes: 80_000,
      requests: 5,
      byType: {
        document: 1000,
        script: 70_000,
        style: 0,
        image: 0,
        font: 9000,
        media: 0,
        other: 0,
      },
      byParty: { first: 21_000, third: 59_000 },
    });
  });

  it('groups third parties by company with their category', () => {
    expect(parts.thirdParties).toEqual([
      { name: 'Google Tag Manager', category: 'tag-manager', requests: 1, transferBytes: 50_000 },
      { name: 'Google Fonts', category: 'cdn', requests: 2, transferBytes: 9000 },
    ]);
  });

  it('lists the heaviest resources without query strings, skipping cached ones', () => {
    const p = speedFromCapture(
      sampleCapture({
        requests: [
          sampleRequest({
            url: 'https://www.example.com/big.jpg?token=secret',
            resourceType: 'Image',
            transferBytes: 900,
          }),
          sampleRequest({
            url: 'https://www.example.com/cached.js',
            resourceType: 'Script',
            transferBytes: 0,
          }),
        ],
      }),
    );
    expect(p.heaviest).toEqual([
      { url: 'https://www.example.com/big.jpg', type: 'image', transferBytes: 900 },
    ]);
  });

  it('orders the waterfall by start time and summarizes rows past the cap', () => {
    const requests = Array.from({ length: WATERFALL_ROWS + 5 }, (_, i) =>
      sampleRequest({
        url: `https://www.example.com/${i}.js`,
        resourceType: 'Script',
        transferBytes: 10,
        timing: {
          startMs: WATERFALL_ROWS + 5 - i,
          dnsMs: -1,
          connectMs: -1,
          tlsMs: -1,
          waitMs: 3,
          downloadMs: 1,
        },
      }),
    );
    requests.push(
      sampleRequest({
        url: 'https://www.example.com/no-timing',
        timing: null,
        failure: 'net::ERR_ABORTED',
      }),
    );
    const p = speedFromCapture(sampleCapture({ requests }));
    expect(p.waterfall.rows).toHaveLength(WATERFALL_ROWS);
    expect(p.waterfall.rows[0]?.url).toBe(`https://www.example.com/${WATERFALL_ROWS + 4}.js`);
    expect(p.waterfall.rows.every((r, i, a) => i === 0 || a[i - 1]!.startMs <= r.startMs)).toBe(
      true,
    );
    // The 5 latest scripts and the request without timing are summarized.
    expect(p.waterfall.rest).toEqual({ count: 6, transferBytes: 5 * 10 + 1000 });
  });

  it('keeps phases, marks third parties and failures in waterfall rows', () => {
    const rows = parts.waterfall.rows;
    expect(rows[0]).toMatchObject({
      type: 'document',
      thirdParty: false,
      connectMs: 20,
      tlsMs: 15,
      failed: false,
    });
    expect(rows.find((r) => r.url.includes('googletagmanager'))?.thirdParty).toBe(true);
  });

  it('reports unused JS and CSS bytes with the top files by waste', () => {
    const p = speedFromCapture(
      sampleCapture({
        coverage: {
          js: [
            { url: 'https://www.example.com/a.js?v=1', totalBytes: 1000, usedBytes: 250 },
            { url: 'https://www.example.com/b.js', totalBytes: 400, usedBytes: 400 },
            { url: 'https://www.example.com/empty.js', totalBytes: 0, usedBytes: 0 },
            { url: 'https://www.example.com/odd.js', totalBytes: 100, usedBytes: 150 },
          ],
          css: [],
        },
      }),
    );
    expect(p.unused.js.totalBytes).toBe(1500);
    expect(p.unused.js.unusedBytes).toBe(750);
    expect(p.unused.js.files[0]).toEqual({
      url: 'https://www.example.com/a.js',
      totalBytes: 1000,
      unusedBytes: 750,
      unusedPercent: 75,
    });
    expect(p.unused.css).toEqual({ totalBytes: 0, unusedBytes: 0, files: [] });
  });

  it('fits the section schema once the Lighthouse, CrUX and grade parts are added', () => {
    const section = {
      schemaVersion: 1,
      lighthouse: {
        runsCompleted: 0,
        runsPlanned: 1,
        score: null,
        range: null,
        metrics: null,
        opportunities: [],
        missingReason: 'timeout',
      },
      crux: {
        level: null,
        lcp: null,
        inp: null,
        cls: null,
        fcp: null,
        ttfb: null,
        missingReason: 'no data',
      },
      ...parts,
      grade: { grade: null, explanation: 'No grade', between: null },
    };
    expect(SpeedSectionSchema.safeParse(section).success).toBe(true);
  });
});
