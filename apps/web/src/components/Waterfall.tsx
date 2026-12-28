import { Fragment, useState } from 'react';
import type { SpeedSection } from '@openhood/shared';
import { formatBytes, plural, secondsFine, withoutScheme } from '../lib/format.js';
import { useMedia } from './hooks.js';

type Row = SpeedSection['waterfall']['rows'][number];

const PHASES = [
  ['dnsMs', 'name lookup', 'ph-dns'],
  ['connectMs', 'connect', 'ph-connect'],
  ['tlsMs', 'secure', 'ph-tls'],
  ['waitMs', 'waiting for the server', 'ph-wait'],
  ['downloadMs', 'download', 'ph-download'],
] as const;

const FIRST_ROWS = 30;
type Party = 'all' | 'first' | 'third';
type Kind = 'all' | 'script' | 'image' | 'other';

const kindOf = (r: Row): Exclude<Kind, 'all'> =>
  r.type === 'script' ? 'script' : r.type === 'image' ? 'image' : 'other';

const total = (r: Row) => PHASES.reduce((sum, [k]) => sum + Math.max(0, r[k]), 0);

function phaseText(r: Row): string {
  return PHASES.filter(([k]) => r[k] > 0)
    .map(([k, name]) => `${name} ${secondsFine(r[k])} s`)
    .join(', ');
}

/** The requests in load order, as a table: every number readable, bars drawn beside them. */
export function Waterfall({ waterfall }: { waterfall: SpeedSection['waterfall'] }) {
  const [party, setParty] = useState<Party>('all');
  const [kind, setKind] = useState<Kind>('all');
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const narrow = useMedia('(max-width: 639px)');
  const rows = waterfall.rows;
  const span = Math.max(
    1000,
    Math.ceil(Math.max(...rows.map((r) => r.startMs + total(r)), 0) / 1000) * 1000,
  );
  const filtered = rows
    .map((r, i) => ({ r, n: i + 1 }))
    .filter(({ r }) => (party === 'all' ? true : party === 'third' ? r.thirdParty : !r.thirdParty))
    .filter(({ r }) => (kind === 'all' ? true : kindOf(r) === kind));
  const shown = showAll ? filtered : filtered.slice(0, FIRST_ROWS);
  const count = (pred: (r: Row) => boolean) => rows.filter(pred).length;
  const pct = (ms: number) => `${(ms / span) * 100}%`;

  const filterButton = <T extends string>(
    value: T,
    current: T,
    set: (v: T) => void,
    text: string,
  ) => (
    <button
      type="button"
      className="btn"
      aria-pressed={value === current}
      onClick={() => set(value)}
    >
      {text}
    </button>
  );

  return (
    <div>
      <div className="mt-2 mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="group" aria-label="Party" className="flex flex-wrap gap-1.5">
          {filterButton<Party>('all', party, setParty, `All ${rows.length}`)}
          {filterButton<Party>(
            'first',
            party,
            setParty,
            `First party ${count((r) => !r.thirdParty)}`,
          )}
          {filterButton<Party>(
            'third',
            party,
            setParty,
            `Third party ${count((r) => r.thirdParty)}`,
          )}
        </div>
        <div role="group" aria-label="Type" className="flex flex-wrap gap-1.5">
          {filterButton<Kind>('all', kind, setKind, 'All types')}
          {filterButton<Kind>(
            'script',
            kind,
            setKind,
            `Scripts ${count((r) => kindOf(r) === 'script')}`,
          )}
          {filterButton<Kind>(
            'image',
            kind,
            setKind,
            `Images ${count((r) => kindOf(r) === 'image')}`,
          )}
          {filterButton<Kind>(
            'other',
            kind,
            setKind,
            `Other ${count((r) => kindOf(r) === 'other')}`,
          )}
        </div>
        <span aria-hidden="true" className="note flex flex-wrap gap-3">
          {PHASES.map(([, name, cls]) => (
            <span key={cls} className="flex items-center gap-1">
              <span className={`${cls} inline-block h-[9px] w-3`} />
              {name === 'waiting for the server' ? 'wait (striped)' : name}
            </span>
          ))}
        </span>
      </div>
      <p className="sr-only" aria-live="polite">
        {plural(filtered.length, 'request', 'requests')} match the filters.
      </p>
      {narrow ? (
        <ol
          className="mono m-0 list-none border-t border-line-soft p-0 text-[13px]"
          aria-label={`Requests, ${shown.length} of ${filtered.length} shown`}
        >
          {shown.map(({ r, n }) => (
            <li key={n} className="border-b border-line-soft">
              <button
                type="button"
                aria-expanded={open === n}
                onClick={() => setOpen(open === n ? null : n)}
                className="block min-h-11 w-full cursor-pointer border-0 bg-transparent py-2 text-left text-ink"
              >
                <span className="flex justify-between gap-2">
                  <span className="min-w-0 truncate">
                    {n} {r.thirdParty && <b className="font-medium">3rd </b>}
                    {withoutScheme(r.url)}
                  </span>
                  <span className="flex-none">
                    {secondsFine(r.startMs)} +{secondsFine(total(r))}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="mt-1.5 flex"
                  style={{ marginLeft: pct(r.startMs) }}
                >
                  {PHASES.map(([k, , cls]) =>
                    r[k] > 0 ? (
                      <span
                        key={k}
                        className={`${cls} block h-2`}
                        style={{ width: pct(r[k]), minWidth: 1 }}
                      />
                    ) : null,
                  )}
                </span>
              </button>
              {open === n && (
                <p className="m-0 pb-2 break-all text-muted">
                  {r.url}. {r.status === null ? 'No status' : `Status ${r.status}`},{' '}
                  {formatBytes(r.transferBytes)}. {phaseText(r) || 'No timing recorded.'}
                </p>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <div className="overflow-x-auto border border-line">
          <table className="tbl mono min-w-[720px] [&_td]:text-[13px] [&_th]:text-[13px]">
            <caption className="sr-only">
              Requests in load order, {shown.length} of {filtered.length} shown. Times in seconds
              from the start of the load.
            </caption>
            <thead>
              <tr>
                <th scope="col" className="w-[4%] pl-2">
                  #
                </th>
                <th scope="col" className="w-[40%]">
                  Request
                </th>
                <th scope="col" className="w-[6%]">
                  Party
                </th>
                <th scope="col" className="w-[6%]">
                  Type
                </th>
                <th scope="col" className="w-[6%]">
                  Start
                </th>
                <th scope="col" className="w-[6%]">
                  Time
                </th>
                <th scope="col" className="w-[32%]">
                  <span className="sr-only">Timing bar, </span>0 to {span / 1000} s
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ r, n }) => (
                <Fragment key={n}>
                  <tr>
                    <td className="pl-2">{n}</td>
                    <td className="max-w-0">
                      <button
                        type="button"
                        className="block w-full cursor-pointer truncate bg-transparent p-0 text-left text-ink hover:underline"
                        aria-expanded={open === n}
                        aria-controls={`req-${n}`}
                        title={withoutScheme(r.url)}
                        onClick={() => setOpen(open === n ? null : n)}
                      >
                        {withoutScheme(r.url)}
                      </button>
                    </td>
                    <td>{r.thirdParty ? <b className="font-medium">3rd</b> : '1st'}</td>
                    <td>{r.type}</td>
                    <td>{secondsFine(r.startMs)}</td>
                    <td>{secondsFine(total(r))}</td>
                    <td>
                      <span
                        className="flex"
                        title={phaseText(r)}
                        style={{ marginLeft: pct(r.startMs) }}
                      >
                        {PHASES.map(([k, , cls]) =>
                          r[k] > 0 ? (
                            <span
                              key={k}
                              className={`${cls} block h-[9px]`}
                              style={{ width: pct(r[k]), minWidth: 1 }}
                            />
                          ) : null,
                        )}
                      </span>
                      <span className="sr-only">{phaseText(r)}</span>
                    </td>
                  </tr>
                  {open === n && (
                    <tr id={`req-${n}`}>
                      <td />
                      <td colSpan={6} className="bg-panel">
                        <span className="block break-all">{r.url}</span>
                        <span className="mt-1 block text-muted">
                          {r.status === null ? 'no status' : `status ${r.status}`},{' '}
                          {formatBytes(r.transferBytes)}
                          {r.failed ? ', failed' : ''}. {phaseText(r) || 'No timing recorded.'}
                        </span>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {waterfall.rest.count > 0 && (showAll || filtered.length <= FIRST_ROWS) && (
                <tr>
                  <td />
                  <td colSpan={6} className="text-muted">
                    {plural(waterfall.rest.count, 'more request', 'more requests')} after the first
                    150, {formatBytes(waterfall.rest.transferBytes)} in all. The report keeps the
                    first 150 one by one.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {narrow && (
        <p className="note mt-1 mb-0">
          Start and duration in seconds. Open a row for its address and phases.
        </p>
      )}
      {filtered.length > FIRST_ROWS && (
        <button type="button" className="btn mt-2" onClick={() => setShowAll(!showAll)}>
          {showAll ? `Show the first ${FIRST_ROWS}` : `Show all ${filtered.length} requests`}
        </button>
      )}
    </div>
  );
}
