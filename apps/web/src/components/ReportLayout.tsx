import { useState, type ReactNode } from 'react';
import { dataOf, gradeLines, type ReportView } from '../lib/report.js';
import { findingsOf } from '../lib/findings.js';
import { timelineOf } from '../lib/timeline.js';
import { failSentence } from '../lib/messages.js';
import { Findings } from './Findings.js';
import { GradeMark } from './Grade.js';
import { useMedia } from './hooks.js';
import {
  OverviewBody,
  PrivacyBody,
  SectionShell,
  SecurityBody,
  SpeedBody,
  TechBody,
} from './Sections.js';
import { Timeline } from './Timeline.js';

export interface ReportMeta {
  url: string;
  sample: boolean;
}

/** Address as host plus the rest, so a very long address does not push everything around. */
function splitUrl(url: string): { host: string; rest: string } {
  try {
    const u = new URL(url);
    return { host: u.host, rest: `${u.pathname === '/' ? '' : u.pathname}${u.search}` };
  } catch {
    return { host: url, rest: '' };
  }
}

/**
 * The report: header, load timeline, graded sections in a rail, findings with their evidence,
 * then each section in full. Used for finished reports and, while a scan runs, for the sections
 * that have arrived.
 */
export function ReportLayout(props: {
  view: ReportView;
  meta: ReportMeta;
  /** Date line and buttons for the header. */
  headerExtra: ReactNode;
  /** Bar above the header (shared view) or below it (age note). */
  banner?: ReactNode;
  /** Progress pane while a scan runs. */
  progress?: ReactNode;
  live: boolean;
}) {
  const { view } = props;
  const wide = useMedia('(min-width: 1280px)');
  const railed = useMedia('(min-width: 1024px)');
  const [showUrl, setShowUrl] = useState(false);
  const { host, rest } = splitUrl(props.meta.url);

  const grades = gradeLines(view, failSentence);
  const findings = findingsOf(view, failSentence);
  const overview = dataOf(view.overview);
  const speed = dataOf(view.speed);
  const security = dataOf(view.security);
  const timeline = speed ? timelineOf(speed, security, overview?.page.loadMs ?? null) : null;
  const g = (k: 'privacy' | 'security' | 'speed') => grades.find((x) => x.key === k);

  const rail = (
    <ol className="m-0 list-none p-0 text-[13px]">
      <li>
        <a href="#findings" className="block px-4 py-2 text-ink no-underline hover:bg-tint">
          Findings <span className="text-muted">{findings.length}</span>
        </a>
      </li>
      {grades.map((line) => (
        <li key={line.key}>
          <a
            href={`#${line.key}`}
            className="grid grid-cols-[1.75rem_1fr] gap-x-2 px-4 py-2 text-ink no-underline hover:bg-tint"
          >
            <GradeMark grade={line.grade} />
            <span>
              {line.label}
              <span className="block text-muted">{line.short}</span>
            </span>
          </a>
        </li>
      ))}
      {[
        [
          'tech',
          'Tech stack',
          dataOf(view.tech)
            ? `${dataOf(view.tech)!.technologies.length} found. Not graded`
            : 'Not graded',
        ],
        ['overview', 'Overview', 'Not graded'],
      ].map(([id, label, note]) => (
        <li key={id}>
          <a
            href={`#${id}`}
            className="grid grid-cols-[1.75rem_1fr] gap-x-2 px-4 py-2 text-ink no-underline hover:bg-tint"
          >
            <span />
            <span>
              {label}
              <span className="block text-muted">{note}</span>
            </span>
          </a>
        </li>
      ))}
    </ol>
  );

  return (
    <>
      {props.banner}
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-5 py-2.5">
        {props.meta.sample && <span className="sample-tag">Sample data</span>}
        <h1 className="m-0 min-w-0 text-[17px] break-all">{host}</h1>
        {rest && (
          <span
            className="mono hidden min-w-0 flex-[1_1_240px] truncate text-[13px] text-muted md:block"
            title={rest}
          >
            {rest}
          </span>
        )}
        {rest && (
          <button
            type="button"
            className="btn"
            aria-expanded={showUrl}
            aria-controls="full-url"
            onClick={() => setShowUrl(!showUrl)}
          >
            {showUrl ? 'Hide full address' : 'Full address'}
          </button>
        )}
        {props.headerExtra}
      </header>
      {showUrl && (
        <p
          id="full-url"
          className="mono m-0 border-b border-line bg-panel px-5 py-2 text-[13px] break-all"
        >
          {props.meta.url}
        </p>
      )}

      {props.progress}

      <section aria-label="Load timeline" className="border-b border-line bg-panel px-5 pt-3 pb-4">
        {timeline && speed ? (
          <Timeline data={timeline} requestCount={speed.weight.requests} />
        ) : (
          <p className="note m-0">
            {view.speed.state === 'failed'
              ? `No load timeline: ${failSentence(view.speed.reason).toLowerCase()}`
              : 'The load timeline appears once the page load has been recorded.'}
          </p>
        )}
      </section>

      {!railed && (
        <nav aria-label="Grades" className="grid grid-cols-3 border-b border-line">
          {grades.map((line, i) => (
            <a
              key={line.key}
              href={`#${line.key}`}
              className={`px-3 py-2.5 text-[13px] text-ink no-underline ${i < 2 ? 'border-r border-line' : ''}`}
            >
              <GradeMark grade={line.grade} /> {line.label}
              <span className="block text-muted">{line.short}</span>
            </a>
          ))}
        </nav>
      )}

      <div className="flex items-start">
        {railed && (
          <nav
            aria-label="Sections and grades"
            className="sticky top-0 w-[240px] flex-none self-start border-r border-line py-3"
          >
            {rail}
          </nav>
        )}
        <main id="main" className="min-w-0 flex-1 px-5 pt-4">
          <section id="findings" aria-labelledby="findings-h" className="scroll-mt-4 pb-8">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <h2 id="findings-h" className="m-0 text-base">
                Findings, most serious first
              </h2>
              <span className="note">
                {wide ? 'Select one to inspect its evidence' : 'Select one to see its evidence'}
              </span>
            </div>
            <div className="mt-2">
              {props.live && findings.length === 0 ? (
                <p className="note m-0">Findings appear as sections arrive.</p>
              ) : (
                <Findings findings={findings} wide={wide} />
              )}
            </div>
          </section>

          <SectionShell
            id="privacy"
            title="Privacy"
            slot={view.security}
            grade={g('privacy')}
            settle={props.live}
          >
            {(s) => <PrivacyBody s={s} />}
          </SectionShell>
          <SectionShell
            id="security"
            title="Security"
            slot={view.security}
            grade={g('security')}
            settle={props.live}
          >
            {(s) => <SecurityBody s={s} />}
          </SectionShell>
          <SectionShell
            id="speed"
            title="Speed"
            slot={view.speed}
            grade={g('speed')}
            settle={props.live}
          >
            {(s) => <SpeedBody s={s} />}
          </SectionShell>
          <SectionShell
            id="tech"
            title="Tech stack"
            slot={view.tech}
            ungraded="Not graded"
            settle={props.live}
          >
            {(t) => <TechBody t={t} />}
          </SectionShell>
          <SectionShell
            id="overview"
            title="Overview"
            slot={view.overview}
            ungraded="Not graded"
            settle={props.live}
          >
            {(o) => <OverviewBody o={o} />}
          </SectionShell>
          <footer className="note border-t border-line py-4">
            IP geolocation by DB-IP, CC BY 4.0. Third-party companies from third-party-web, MIT.{' '}
            <a href="/methodology">How Openhood works</a>
          </footer>
        </main>
      </div>
    </>
  );
}
