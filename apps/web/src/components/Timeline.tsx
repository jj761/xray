import { useMemo, useRef } from 'react';
import { placeLabels, type PlacedLabel } from '../lib/labels.js';
import { formatDuration, plural, secondsFine } from '../lib/format.js';
import type { TimelineData, TrackerMark } from '../lib/timeline.js';
import { useFontsReady, useWidth } from './hooks.js';

const LANE_ROW = 17;
const TICK_LANE = 18;
const MAX_LABEL_ROWS = 6;
const FONT_PX = 13;
const LABEL_GAP = 8;

/** Widths of strings in the font of `el`, measured with a canvas, plus room for padding. */
function measure(el: HTMLElement | null, texts: string[], weight?: number): number[] {
  const ctx = el ? document.createElement('canvas').getContext('2d') : null;
  if (!el || !ctx) return texts.map((t) => t.length * 9 + 8);
  const style = getComputedStyle(el);
  ctx.font = `${weight ?? style.fontWeight} ${FONT_PX}px ${style.fontFamily}`;
  return texts.map((t) => Math.ceil(ctx.measureText(t).width) + 8);
}

interface Placed {
  placed: PlacedLabel[] | null;
  widths: number[];
  rows: number;
}

function place(
  el: HTMLElement | null,
  texts: string[],
  xs: number[],
  axis: number,
  maxRows: number,
  weight?: number,
): Placed {
  const widths = measure(el, texts, weight);
  const placed = placeLabels(
    xs.map((x, i) => ({ x, width: widths[i]! })),
    axis,
    maxRows,
    LABEL_GAP,
  );
  const rows = placed ? Math.max(1, ...placed.map((p) => p.row + 1)) : 1;
  return { placed, widths, rows };
}

/**
 * The first seconds of the page load. Every recorded request is a tick; each advertising or
 * analytics company is named where its first request started. Labels never touch: they are
 * measured and stacked into rows, and when they cannot be kept apart the lane shows ticks only
 * and the names are listed under the strip. Placement is redone on resize, zoom and font load.
 */
export function Timeline({ data, requestCount }: { data: TimelineData; requestCount: number }) {
  const outer = useRef<HTMLDivElement>(null);
  const axisRef = useRef<HTMLDivElement>(null);
  const outerWidth = useWidth(outer);
  const axis = useWidth(axisRef);
  const fonts = useFontsReady();
  const narrow = outerWidth > 0 && outerWidth < 560;

  const ads = data.trackers.filter((t) => t.category === 'advertising');
  const analytics = data.trackers.filter((t) => t.category === 'analytics');
  const summary =
    data.lastTrackerMs === null
      ? 'No trackers contacted'
      : `All ${data.trackers.length} trackers in by ${formatDuration(data.lastTrackerMs)}`;

  const layout = useMemo(() => {
    if (axis === 0) return null;
    const x = (ms: number) => (ms / data.spanMs) * axis;
    const lane = (marks: TrackerMark[]) =>
      place(
        axisRef.current,
        marks.map((m) => m.name),
        marks.map((m) => x(m.atMs)),
        axis,
        MAX_LABEL_ROWS,
      );
    const milestones: Array<{ text: string; at: number; accent: boolean }> = [];
    if (data.lastTrackerMs !== null)
      milestones.push({ text: summary, at: data.lastTrackerMs, accent: true });
    if (data.loadMs !== null)
      milestones.push({
        text: `loaded ${formatDuration(data.loadMs)}`,
        at: data.loadMs,
        accent: false,
      });
    return {
      ads: lane(ads),
      analytics: lane(analytics),
      milestones,
      milestonePlaced: place(
        axisRef.current,
        milestones.map((m) => m.text),
        milestones.map((m) => x(m.at)),
        axis,
        milestones.length,
        600,
      ),
    };
    // Measured again when the axis width or the loaded fonts change.
  }, [axis, fonts, data]);

  const pct = (ms: number) => `${(ms / data.spanMs) * 100}%`;
  const seconds = Array.from({ length: data.spanMs / 1000 + 1 }, (_, i) => i);
  const step = axis > 0 && axis / seconds.length < 40 ? 2 : 1;
  const laneHeight = (p: Placed | undefined) => (p ? p.rows * LANE_ROW + 4 : TICK_LANE);
  const listNames =
    layout !== null &&
    ((layout.ads.placed === null && ads.length > 0) ||
      (layout.analytics.placed === null && analytics.length > 0));

  const lanes = [
    {
      key: 'first',
      title: `Your site, ${plural(data.firstParty.length, 'request', 'requests')}`,
      h: TICK_LANE,
    },
    {
      key: 'ads',
      title: `Advertising, ${plural(ads.length, 'company', 'companies')}`,
      h: laneHeight(layout?.ads),
    },
    {
      key: 'analytics',
      title: `Analytics, ${plural(analytics.length, 'company', 'companies')}`,
      h: laneHeight(layout?.analytics),
    },
    { key: 'other', title: `Other third parties, ${data.otherThird.length}`, h: TICK_LANE },
  ];
  const milestoneHeight = (layout?.milestonePlaced.rows ?? 1) * 18 + 4;

  return (
    <figure className="m-0" aria-labelledby="timeline-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="timeline-title" className="m-0 text-sm">
          The first {data.spanMs / 1000} seconds, before any interaction
        </h2>
        <p className="note m-0">
          Every one of the {requestCount} recorded requests is a tick. Our browser, desktop, one
          load. <a href="#requests">Same data as a table</a>
        </p>
      </div>

      {/* Read aloud instead of the drawing. */}
      <figcaption className="sr-only">
        {data.trackers.length === 0
          ? 'No advertising or analytics company was contacted while the page loaded.'
          : `${plural(data.trackers.length, 'advertising or analytics company was', 'advertising and analytics companies were')} first contacted at: ${data.trackers
              .map((t) => `${t.name} ${secondsFine(t.atMs)} seconds`)
              .join(', ')}.`}
        {data.loadMs !== null && ` The page finished loading at ${formatDuration(data.loadMs)}.`}
      </figcaption>

      <div ref={outer} className="mt-3" aria-hidden="true" style={{ fontSize: FONT_PX }}>
        {narrow ? (
          <VerticalStrip data={data} />
        ) : (
          <div className="flex gap-3">
            <div className="w-[180px] flex-none">
              <div style={{ height: 18 }} />
              {lanes.map((l) => (
                <div key={l.key} className="truncate" style={{ height: l.h, lineHeight: '18px' }}>
                  {l.title}
                </div>
              ))}
              <div className="text-muted" style={{ height: milestoneHeight, lineHeight: '20px' }}>
                Page milestones
              </div>
            </div>
            <div ref={axisRef} className="relative min-w-0 flex-1">
              <div className="mono relative h-[18px] text-muted">
                {seconds
                  .filter((s) => s % step === 0 || s === seconds.length - 1)
                  .map((s) => (
                    <span
                      key={s}
                      className="absolute top-0"
                      style={s === seconds.length - 1 ? { right: 0 } : { left: pct(s * 1000) }}
                    >
                      {s === 0 ? '0 s' : s === seconds.length - 1 ? `${s} s` : s}
                    </span>
                  ))}
              </div>
              {layout && (
                <>
                  <Ticks ticks={data.firstParty} pct={pct} />
                  <LabelLane marks={ads} p={layout.ads} pct={pct} />
                  <LabelLane marks={analytics} p={layout.analytics} pct={pct} />
                  <Ticks ticks={data.otherThird} pct={pct} faint />
                  <div className="relative" style={{ height: milestoneHeight }}>
                    {layout.milestones.map((m, i) => {
                      const p = layout.milestonePlaced.placed?.[i];
                      if (!p) return null;
                      return (
                        <span
                          key={m.text}
                          data-timeline-label
                          className={`absolute whitespace-nowrap px-1 leading-4 ${m.accent ? 'font-semibold text-accent' : ''}`}
                          style={{
                            left: p.left,
                            top: 3 + p.row * 18,
                            width: layout.milestonePlaced.widths[i],
                            textAlign: p.flipped ? 'right' : 'left',
                          }}
                        >
                          {m.text}
                        </span>
                      );
                    })}
                  </div>
                  {data.lastTrackerMs !== null && (
                    <span
                      className="absolute top-[18px] z-0 border-l-2 border-accent"
                      style={{ left: pct(data.lastTrackerMs), bottom: milestoneHeight }}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {!narrow && (listNames || data.unplaced.length > 0) && (
        <p className="note mt-2 mb-0">
          {listNames &&
            `First contact: ${data.trackers.map((t) => `${t.name} ${secondsFine(t.atMs)} s`).join(', ')}. `}
          {data.unplaced.length > 0 &&
            `${data.unplaced.join(', ')}: first request came after the first 150 recorded, so not on the strip.`}
        </p>
      )}
    </figure>
  );
}

function Ticks(props: { ticks: number[]; pct: (ms: number) => string; faint?: boolean }) {
  return (
    <div className="relative border-b border-dotted border-line" style={{ height: TICK_LANE }}>
      {props.ticks.map((t, i) => (
        <span
          key={i}
          className="absolute top-0 h-full w-[2px]"
          style={{ left: props.pct(t), background: props.faint ? 'var(--faint)' : 'var(--ink)' }}
        />
      ))}
    </div>
  );
}

function LabelLane(props: { marks: TrackerMark[]; p: Placed; pct: (ms: number) => string }) {
  const { marks, p } = props;
  return (
    <div
      className="relative border-b border-dotted border-line bg-tint"
      style={{ height: p.placed ? p.rows * LANE_ROW + 4 : TICK_LANE }}
    >
      {marks.map((m, i) => {
        const at = p.placed?.[i];
        if (!at) {
          return (
            <span
              key={m.name}
              className="absolute top-0 h-full w-[2px] bg-ink"
              style={{ left: props.pct(m.atMs) }}
            />
          );
        }
        return (
          <span
            key={m.name}
            data-timeline-label
            className="absolute z-[1] whitespace-nowrap bg-tint px-1 leading-[15px]"
            style={{
              left: at.left,
              top: 2 + at.row * LANE_ROW,
              width: p.widths[i],
              textAlign: at.flipped ? 'right' : 'left',
              [at.flipped ? 'borderRight' : 'borderLeft']: '1px solid var(--ink)',
            }}
          >
            {m.name}
          </span>
        );
      })}
    </div>
  );
}

/** Phone layout: time runs down a narrow strip, with the trackers listed beside it. */
function VerticalStrip({ data }: { data: TimelineData }) {
  const height = Math.max(240, data.trackers.length * 22);
  const y = (ms: number) => (ms / data.spanMs) * height;
  const marks = [0, Math.round(data.spanMs / 2000), data.spanMs / 1000];
  return (
    <div className="flex gap-3">
      <div className="relative w-[56px] flex-none border-r border-line-strong" style={{ height }}>
        {marks.map((s) => (
          <span
            key={s}
            className="mono absolute left-0 text-muted"
            style={{ top: Math.min(height - 18, Math.max(0, y(s * 1000) - 9)) }}
          >
            {s} s
          </span>
        ))}
        {data.trackers.map((t) => (
          <span
            key={t.name}
            className="absolute right-1 left-8 h-[2px] bg-ink"
            style={{ top: y(t.atMs) }}
          />
        ))}
      </div>
      <ol className="mono m-0 flex-1 list-none p-0 leading-[22px]">
        {data.trackers.map((t, i) => (
          <li
            key={t.name}
            className={i === data.trackers.length - 1 ? 'font-medium text-accent' : ''}
          >
            {secondsFine(t.atMs)} {t.name}
            {i === data.trackers.length - 1 ? ', last' : ''}
          </li>
        ))}
      </ol>
    </div>
  );
}
