import { FAIL_REASONS, ReportSchema, SECTION_DATA_SCHEMAS } from '@openhood/shared';
import { ALLOWED_PORTS, MAX_URL_LENGTH, type RejectReason } from '@openhood/netguard';
import { describe, expect, it } from 'vitest';
import { sampleReport } from '../sample/harbourline.js';
import { findingsOf } from './findings.js';
import { formatBytes, formatDuration, formatUtc, formatWait } from './format.js';
import { initialLive, reduceLive, stageRows } from './live.js';
import { parseInline, parseMarkdown } from './markdown.js';
import { FAIL_TEXT, INTAKE_TEXT, failSentence, waitText } from './messages.js';
import { gradeLines, viewOf } from './report.js';
import { timelineOf } from './timeline.js';
import type { SecuritySection, SpeedSection } from '@openhood/shared';

describe('sample report', () => {
  it('matches the report and section schemas the API enforces', () => {
    expect(ReportSchema.safeParse(sampleReport).success).toBe(true);
    for (const [name, section] of Object.entries(sampleReport.sections)) {
      const schema = SECTION_DATA_SCHEMAS[name as keyof typeof SECTION_DATA_SCHEMAS]!;
      const parsed = schema.safeParse(section.data);
      expect(parsed.success, `${name}: ${parsed.error?.message ?? ''}`).toBe(true);
    }
  });

  it('is as difficult as the design brief asks', () => {
    const speed = sampleReport.sections.speed!.data as SpeedSection;
    const security = sampleReport.sections.security!.data as SecuritySection;
    expect(speed.waterfall.rows).toHaveLength(140);
    expect(security.thirdParties.companies).toHaveLength(60);
    expect(speed.lighthouse.score).toBeNull();
    expect(speed.crux.missingReason).not.toBeNull();
  });
});

describe('messages', () => {
  it('has a sentence for every failure reason', () => {
    for (const r of FAIL_REASONS) {
      expect(FAIL_TEXT[r].headline).toMatch(/\.$/);
      expect(failSentence(r)).toMatch(/^[A-Z]/);
    }
  });

  it('has a sentence for every intake refusal, with the real limits', () => {
    const reasons: RejectReason[] = [
      'too_long',
      'invalid_characters',
      'invalid_url',
      'bad_scheme',
      'credentials',
      'bad_port',
      'ip_literal',
      'bad_hostname',
      'denylisted',
    ];
    for (const r of reasons) expect(INTAKE_TEXT[r]).toBeTruthy();
    expect(INTAKE_TEXT.too_long).toContain(MAX_URL_LENGTH.toLocaleString('en-US'));
    for (const port of ALLOWED_PORTS) expect(INTAKE_TEXT.bad_port).toContain(String(port));
  });

  it('says how long to wait', () => {
    expect(waitText('busy', 90)).toBe('Too many scans are waiting. Try again in about 2 min.');
    expect(waitText('daily_capacity', 22_320)).toContain('6 h 12 min');
  });
});

describe('format', () => {
  it('gives every number a unit', () => {
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(41_000)).toBe('41 KB');
    expect(formatBytes(4_800_000)).toBe('4.8 MB');
    expect(formatBytes(25_000_000)).toBe('25 MB');
    expect(formatDuration(640)).toBe('640 ms');
    expect(formatDuration(6900)).toBe('6.9 s');
    expect(formatDuration(71_000)).toBe('71 s');
    expect(formatWait(40)).toBe('40 s');
    expect(formatWait(3600)).toBe('1 h');
    expect(formatUtc('2026-12-16T09:14:00Z')).toBe('16 Dec 2026, 09:14 UTC');
  });
});

describe('report view', () => {
  const view = viewOf(sampleReport.sections);

  it('puts every grade next to its reason, and says why when there is none', () => {
    const lines = gradeLines(view, failSentence);
    expect(lines.map((l) => [l.key, l.grade])).toEqual([
      ['privacy', 'F'],
      ['security', 'C'],
      ['speed', null],
    ]);
    for (const l of lines) expect(l.reason.length).toBeGreaterThan(10);
    expect(lines[2]!.short).toBe('No grade: Lighthouse did not finish');
  });

  it('treats a failed section as missing with its reason', () => {
    const failed = viewOf({
      ...sampleReport.sections,
      speed: { status: 'failed', reason: 'timeout' },
    });
    expect(failed.speed).toEqual({ state: 'failed', reason: 'timeout' });
    const speedLine = gradeLines(failed, failSentence).find((l) => l.key === 'speed')!;
    expect(speedLine.reason).toBe('The site did not answer in time.');
  });

  it('lists findings most serious first, with the points each costs', () => {
    const findings = findingsOf(view, failSentence);
    expect(findings[0]!.id).toBe('trackers');
    expect(findings[0]!.effect).toBe('grade F');
    const hsts = findings.find((f) => f.id === 'header-Strict-Transport-Security')!;
    expect(hsts.effect).toBe('15 points lost');
    expect(hsts.evidence).toEqual({
      kind: 'line',
      text: 'strict-transport-security: max-age=86400',
      mark: 'max-age=86400',
    });
    const ranks = findings.map((f) => f.rank);
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
    expect(findings.find((f) => f.id === 'crux')!.result).toBe('no_data');
  });

  it('finds when each tracker was first contacted', () => {
    const t = timelineOf(
      sampleReport.sections.speed!.data as SpeedSection,
      sampleReport.sections.security!.data as SecuritySection,
      6900,
    );
    expect(t.trackers).toHaveLength(14);
    expect(t.trackers[0]).toMatchObject({ name: 'Facebook', atMs: 700 });
    expect(t.lastTrackerMs).toBe(3400);
    expect(t.spanMs).toBe(7000);
    expect(t.unplaced).toEqual([]);
  });
});

describe('live scan state', () => {
  it('follows stages and sections as events arrive', () => {
    let s = reduceLive(initialLive, { type: 'status', stage: 'queued', position: 3 }, 0);
    expect(s.position).toBe(3);
    s = reduceLive(s, { type: 'status', stage: 'quick' }, 2000);
    s = reduceLive(
      s,
      { type: 'section', section: 'speed', status: 'failed', reason: 'timeout' },
      2500,
    );
    s = reduceLive(s, { type: 'status', stage: 'recording' }, 6000);
    const rows = stageRows(s, 9000);
    expect(rows.map((r) => r.status)).toEqual([
      'done',
      'done',
      'done',
      'current',
      'waiting',
      'waiting',
    ]);
    expect(rows[2]!.tookMs).toBe(4000);
    expect(rows[3]!.tookMs).toBe(3000);
    expect(s.sections.speed).toEqual({ status: 'failed', reason: 'timeout' });
    expect(s.arrived).toEqual(['speed']);
    s = reduceLive(s, { type: 'error', reason: 'internal_error' }, 9500);
    expect(stageRows(s, 9500)[3]!.status).toBe('failed');
  });
});

describe('markdown', () => {
  it('reads the parts our docs use', () => {
    const blocks = parseMarkdown(
      [
        '# Title',
        '',
        'Some **bold** and `code`,',
        'on two lines.',
        '',
        '| Grade | Points |',
        '| ----- | ------ |',
        '| A     | 85     |',
        '',
        '- one',
        '  continued',
        '- two',
        '',
        '> quoted',
        '',
        '```',
        'User-agent: OpenhoodScanner',
        '```',
      ].join('\n'),
    );
    expect(blocks.map((b) => b.t)).toEqual([
      'heading',
      'paragraph',
      'table',
      'list',
      'quote',
      'code',
    ]);
    expect(blocks[1]).toEqual({
      t: 'paragraph',
      text: [
        { t: 'text', v: 'Some ' },
        { t: 'strong', v: 'bold' },
        { t: 'text', v: ' and ' },
        { t: 'code', v: 'code' },
        { t: 'text', v: ', on two lines.' },
      ],
    });
    expect(blocks[3]).toMatchObject({
      t: 'list',
      items: [[{ v: 'one continued' }], [{ v: 'two' }]],
    });
  });

  it('reads links', () => {
    expect(parseInline('see [the docs](https://example.com/a)')).toEqual([
      { t: 'text', v: 'see ' },
      { t: 'link', v: 'the docs', href: 'https://example.com/a' },
    ]);
  });
});
