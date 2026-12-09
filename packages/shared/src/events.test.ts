import { describe, expect, it } from 'vitest';
import {
  FAIL_REASONS,
  FAIL_REASON_TEXT,
  ReportSchema,
  decodeEvent,
  isScanId,
  isTerminalEvent,
  newScanId,
} from './index.js';
import { sampleOverview } from './fixtures.js';

const enc = (v: unknown) => JSON.stringify(v);

describe('decodeEvent', () => {
  it('accepts every kind of valid event', () => {
    expect(decodeEvent(enc({ type: 'status', stage: 'queued', position: 3 }))?.event.type).toBe(
      'status',
    );
    expect(decodeEvent(enc({ type: 'done', reportId: 'abc', durationMs: 1200 }))?.event.type).toBe(
      'done',
    );
    expect(decodeEvent(enc({ type: 'error', reason: 'robots_disallowed' }))?.event.type).toBe(
      'error',
    );
    const ok = decodeEvent(
      enc({ type: 'section', section: 'overview', status: 'ok', data: sampleOverview }),
    );
    expect(ok?.problem).toBeUndefined();
    expect(ok?.event).toMatchObject({ type: 'section', status: 'ok' });
  });

  it('accepts a failed section with a reason and no data', () => {
    const r = decodeEvent(
      enc({ type: 'section', section: 'overview', status: 'failed', reason: 'timeout' }),
    );
    expect(r).toEqual({
      event: { type: 'section', section: 'overview', status: 'failed', reason: 'timeout' },
    });
  });

  it('replaces a section whose data does not match its schema with a failed section', () => {
    const r = decodeEvent(
      enc({ type: 'section', section: 'overview', status: 'ok', data: { nope: true } }),
    );
    expect(r?.event).toEqual({
      type: 'section',
      section: 'overview',
      status: 'failed',
      reason: 'internal_error',
    });
    expect(r?.problem).toContain('invalid');
  });

  it('replaces an ok section that has no data', () => {
    const r = decodeEvent(enc({ type: 'section', section: 'overview', status: 'ok' }));
    expect(r?.event).toMatchObject({ status: 'failed', reason: 'internal_error' });
  });

  it('replaces a failed section that has no reason', () => {
    const r = decodeEvent(enc({ type: 'section', section: 'overview', status: 'failed' }));
    expect(r?.event).toMatchObject({ status: 'failed', reason: 'internal_error' });
  });

  it('replaces a section that has an unknown status but a known name', () => {
    const r = decodeEvent(enc({ type: 'section', section: 'overview', status: 'great' }));
    expect(r?.event).toEqual({
      type: 'section',
      section: 'overview',
      status: 'failed',
      reason: 'internal_error',
    });
  });

  it('refuses data for a section that does not exist yet', () => {
    const r = decodeEvent(enc({ type: 'section', section: 'speed', status: 'ok', data: {} }));
    expect(r?.event).toMatchObject({
      section: 'speed',
      status: 'failed',
      reason: 'internal_error',
    });
  });

  it.each([
    '',
    'not json',
    enc({ type: 'nope' }),
    enc({ type: 'status', stage: 'flying' }),
    enc(42),
  ])('drops %j, which is not an event', (raw) => {
    expect(decodeEvent(raw)).toBeUndefined();
  });

  it('knows which events end a scan', () => {
    expect(isTerminalEvent({ type: 'done', reportId: 'x', durationMs: 1 })).toBe(true);
    expect(isTerminalEvent({ type: 'error', reason: 'timeout' })).toBe(true);
    expect(isTerminalEvent({ type: 'status', stage: 'quick' })).toBe(false);
  });
});

describe('newScanId', () => {
  it('makes 10 character base62 ids', () => {
    for (let i = 0; i < 200; i++) expect(isScanId(newScanId())).toBe(true);
  });

  it('does not repeat in a small sample and uses the whole alphabet', () => {
    const ids = new Set<string>();
    const chars = new Set<string>();
    for (let i = 0; i < 3000; i++) {
      const id = newScanId();
      ids.add(id);
      for (const c of id) chars.add(c);
    }
    expect(ids.size).toBe(3000);
    expect(chars.size).toBe(62);
  });

  it('rejects ids of the wrong shape', () => {
    expect(isScanId('short')).toBe(false);
    expect(isScanId('abcdefghi!')).toBe(false);
    expect(isScanId('abcdefghijk')).toBe(false);
  });
});

describe('failure reasons', () => {
  it('has a plain sentence for every reason', () => {
    for (const reason of FAIL_REASONS) expect(FAIL_REASON_TEXT[reason].length).toBeGreaterThan(10);
  });
});

describe('ReportSchema', () => {
  it('accepts a report with a missing section', () => {
    const report = {
      schemaVersion: 1,
      scanId: 'abcdefghij',
      inputUrl: 'https://example.com/',
      finalUrl: 'https://example.com/',
      createdAt: '2026-12-09T00:00:00.000Z',
      finishedAt: '2026-12-09T00:00:05.000Z',
      sections: { overview: { status: 'ok', data: sampleOverview } },
      grades: {},
      rulesetVersion: '',
    };
    expect(ReportSchema.safeParse(report).success).toBe(true);
  });
});
