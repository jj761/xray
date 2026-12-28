import { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { recalledUrl } from '../lib/visit.js';
import { CopyLink, SiteBar, SkipLink } from '../components/Chrome.js';
import { ReportLayout } from '../components/ReportLayout.js';
import { useNow } from '../components/hooks.js';
import { useScan } from '../components/useScan.js';
import { formatDuration } from '../lib/format.js';
import { STAGE_TEXT, stageRows, type LiveState } from '../lib/live.js';
import { FAIL_TEXT } from '../lib/messages.js';
import { dataOf, viewOf } from '../lib/report.js';
import { submitScan } from '../lib/api.js';
import { NotFound } from './NotFound.js';

const SECTION_NAME: Record<string, string> = {
  overview: 'Overview',
  tech: 'Tech stack',
  speed: 'Speed',
  security: 'Security and privacy',
};

const MARK = { done: '■', current: '◧', failed: '✕', waiting: '□' } as const;

export function ScanPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { state, connection } = useScan(id);
  const startedAt = useRef(Date.now());
  const now = useNow(state.done === null && state.error === null);
  const view = viewOf(state.sections);
  const url =
    (location.state as { url?: string } | null)?.url ??
    recalledUrl(id) ??
    dataOf(view.overview)?.finalUrl ??
    '';

  useEffect(() => {
    if (state.done)
      void navigate(`/r/${state.done.reportId}`, { replace: true, state: { own: true } });
  }, [state.done, navigate]);

  if (connection === 'not_found') return <NotFound />;
  const elapsed = now - startedAt.current;

  if (state.error) {
    return <Stopped id={id} url={url} state={state} elapsed={elapsed} />;
  }

  const progress = (
    <div className="flex flex-wrap border-b border-line">
      <div className="min-w-0 flex-[1_1_300px] px-5 py-3">
        <h2 className="mt-0 mb-1 text-sm">Progress</h2>
        <StageList state={state} elapsed={elapsed} />
      </div>
      <div className="flex-[2_1_360px] px-5 py-3 text-[13px] text-ink-2">
        {state.stage === 'queued' && state.position !== null && (
          <p className="mt-0">
            <b className="font-semibold">
              {state.position === 1
                ? 'Yours is next.'
                : `${state.position - 1} scans ahead of yours.`}
            </b>{' '}
            The page updates by itself.
          </p>
        )}
        <p className="mt-0 mb-0">
          You can close this page: the link keeps working and shows the finished report.
        </p>
        <p className="sr-only" aria-live="polite">
          {state.arrived.map((s) => `${SECTION_NAME[s] ?? s} section ready.`).join(' ')}
        </p>
      </div>
    </div>
  );

  return (
    <>
      <SkipLink />
      <SiteBar />
      {connection === 'reconnecting' && (
        <p role="status" className="m-0 border-b border-l-4 border-line border-l-ink px-5 py-2.5">
          <b className="font-semibold">Lost the connection to Openhood.</b> Reconnecting. The scan
          keeps running on our side; nothing is lost.
        </p>
      )}
      <ReportLayout
        view={view}
        meta={{ url: url || 'Scan in progress', sample: false }}
        live
        progress={progress}
        headerExtra={
          <>
            <span className="text-[13px] text-muted">
              Scanning, {formatDuration(elapsed)} so far.
            </span>
            <CopyLink path={`/scan/${id}`} />
          </>
        }
      />
    </>
  );
}

function StageList({ state, elapsed }: { state: LiveState; elapsed: number }) {
  const rows = stageRows(state, performance.now());
  return (
    <ol className="m-0 list-none p-0 text-[13px]">
      {rows.map((r) => (
        <li
          key={r.stage}
          aria-current={r.status === 'current' ? 'step' : undefined}
          className={`grid grid-cols-[1.25rem_1fr_auto] gap-2 border-b border-line-soft py-1.5 ${r.status === 'current' ? 'bg-tint pl-1.5 shadow-[inset_3px_0_0_var(--accent)]' : ''} ${r.status === 'waiting' ? 'text-muted' : ''}`}
        >
          <span aria-hidden="true">{MARK[r.status]}</span>
          <span>
            {r.status === 'current' ? (
              <b className="font-semibold">{STAGE_TEXT[r.stage]}</b>
            ) : (
              STAGE_TEXT[r.stage]
            )}
            <span className="sr-only">
              {r.status === 'done'
                ? ', done'
                : r.status === 'current'
                  ? ', in progress'
                  : r.status === 'failed'
                    ? ', stopped here'
                    : ', not started'}
            </span>
          </span>
          {/* Times only while watching live; a replayed scan arrives all at once. */}
          <span className="mono text-muted">
            {r.tookMs !== null && r.tookMs >= 500 && elapsed > 1500 ? formatDuration(r.tookMs) : ''}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Stopped(props: { id: string; url: string; state: LiveState; elapsed: number }) {
  const navigate = useNavigate();
  const reason = props.state.error!;
  const text = FAIL_TEXT[reason] ?? FAIL_TEXT.internal_error;
  let host = props.url;
  try {
    host = new URL(props.url).host;
  } catch {
    // Keep the text as given.
  }
  return (
    <>
      <SkipLink />
      <SiteBar />
      <main id="main" className="mx-auto max-w-[760px] px-5 pt-10 pb-16">
        {host && <p className="note m-0 break-all">{host}</p>}
        <h1 className="mt-1 mb-0 text-xl">The scan stopped: {text.headline}</h1>
        <p className="mt-2">No report was made from this scan, so there are no grades.</p>
        <h2 className="mt-6 mb-1 text-sm">How far it got</h2>
        <StageList state={props.state} elapsed={props.elapsed} />
        <div className="mt-5 flex flex-wrap gap-2">
          {text.retry && props.url && (
            <button
              type="button"
              className="btn btn-primary min-h-10 px-4"
              onClick={() => {
                void submitScan(props.url, true).then((r) => {
                  if (r.kind === 'started')
                    void navigate(`/scan/${r.scanId}`, { state: { url: props.url } });
                  else if (r.kind === 'cached')
                    void navigate(`/r/${r.reportId}`, { state: { own: true } });
                  else void navigate('/');
                });
              }}
            >
              Try again
            </button>
          )}
          <a href="/" className="btn inline-flex min-h-10 items-center px-4 no-underline">
            Scan another page
          </a>
        </div>
        {reason === 'denylisted' && (
          <p className="note mt-3">
            <Link to="/scanner">About opting out</Link>
          </p>
        )}
      </main>
    </>
  );
}
