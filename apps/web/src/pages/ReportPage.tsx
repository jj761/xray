import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate, useParams } from 'react-router';
import { CopyLink, SkipLink } from '../components/Chrome.js';
import { ReportLayout } from '../components/ReportLayout.js';
import { fetchReport, NotFoundError, submitScan } from '../lib/api.js';
import { formatAge, formatUtc } from '../lib/format.js';
import { viewOf } from '../lib/report.js';
import { NotFound } from './NotFound.js';
import { SAMPLE_ID } from '../sample/id.js';
import { isOwn } from '../lib/visit.js';

const DAY_MS = 24 * 3_600_000;

export function ReportPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const own = (location.state as { own?: boolean } | null)?.own === true || isOwn(id);
  const query = useQuery({
    queryKey: ['report', id],
    queryFn: () => fetchReport(id),
    retry: (count, error) => !(error instanceof NotFoundError) && count < 2,
  });

  if (query.error instanceof NotFoundError) return <NotFound />;
  if (query.isError) {
    return (
      <main id="main" className="mx-auto max-w-[760px] px-5 pt-10">
        <h1 className="text-xl">The report could not be loaded.</h1>
        <p>Openhood did not answer. Check your connection and reload the page.</p>
      </main>
    );
  }
  if (!query.data) {
    return (
      <main id="main" className="px-5 pt-10" aria-busy="true">
        <p className="note">Loading the report.</p>
      </main>
    );
  }

  const report = query.data;
  const sample = report.scanId === SAMPLE_ID;
  const finished = report.finishedAt ?? report.createdAt;
  const age = Date.now() - new Date(finished).getTime();
  const old = age > DAY_MS;
  const url = report.finalUrl ?? report.inputUrl;

  const scanAgain = async () => {
    const r = await submitScan(report.inputUrl);
    if (r.kind === 'started')
      void navigate(`/scan/${r.scanId}`, { state: { url: report.inputUrl } });
    else if (r.kind === 'cached') void navigate(`/r/${r.reportId}`, { state: { own: true } });
  };

  const banner = (
    <>
      <SkipLink />
      {!own && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-5 py-2 text-[13px]">
          <a href="/" className="text-[15px] font-semibold text-ink no-underline">
            Openhood
          </a>
          <span className="text-ink-2">
            {sample
              ? 'A made-up report that shows every part of the layout, including missing data.'
              : 'Someone shared this report with you. Openhood inspects public web pages and explains what it finds.'}
          </span>
          <a href="/" className="ml-auto">
            Scan your own page
          </a>
        </div>
      )}
      {own && (
        <div className="flex border-b border-line px-5 py-2">
          <a href="/" className="text-[15px] font-semibold text-ink no-underline">
            Openhood
          </a>
        </div>
      )}
    </>
  );

  return (
    <ReportLayout
      view={viewOf(report.sections)}
      meta={{ url, sample }}
      live={false}
      banner={banner}
      progress={
        old && !sample ? (
          <p role="note" className="m-0 border-b border-line bg-panel px-5 py-2 text-[13px]">
            <b className="font-semibold">Scanned {formatAge(finished, Date.now())} ago,</b> on{' '}
            {formatUtc(finished)}. The site may have changed since. Scan again to see it as it is
            now; this report stays at its link.
          </p>
        ) : undefined
      }
      headerExtra={
        <>
          <span className="text-[13px] text-muted">{formatUtc(finished)}</span>
          <CopyLink path={`/r/${id}`} />
          {!sample && (
            <>
              <button
                type="button"
                className="btn"
                disabled={!old}
                aria-describedby={old ? undefined : 'rescan-note'}
                onClick={() => void scanAgain()}
              >
                Scan again
              </button>
              {!old && (
                <span id="rescan-note" className="text-[13px] text-muted">
                  Possible after{' '}
                  {formatUtc(new Date(new Date(finished).getTime() + DAY_MS).toISOString())}
                </span>
              )}
            </>
          )}
        </>
      }
    />
  );
}
