// State of a running scan, built from its events. A pure reducer, so it can be tested without a
// server; the hook in components/useScan.ts feeds it from the event stream.

import type { FailReason, ReportSections, ScanEvent, Stage } from '@openhood/shared';

export const STAGE_ORDER: readonly Stage[] = [
  'queued',
  'intake',
  'quick',
  'recording',
  'lighthouse',
  'analyzing',
];

export const STAGE_TEXT: Record<Stage, string> = {
  queued: 'Waiting in line',
  intake: 'Checking the address and robots.txt',
  quick: 'First fetch: headers, certificate, DNS',
  recording: 'Recording the page load in a real browser',
  lighthouse: 'Lighthouse runs',
  analyzing: 'Grades and summary',
};

export interface LiveState {
  stage: Stage | null;
  position: number | null;
  /** When each stage started, in ms since the page opened. */
  stageStarts: Partial<Record<Stage, number>>;
  sections: ReportSections;
  /** Sections in the order they arrived, for the one line spoken per section. */
  arrived: string[];
  done: { reportId: string; durationMs: number } | null;
  error: FailReason | null;
}

export const initialLive: LiveState = {
  stage: null,
  position: null,
  stageStarts: {},
  sections: {},
  arrived: [],
  done: null,
  error: null,
};

export function reduceLive(state: LiveState, event: ScanEvent, now: number): LiveState {
  switch (event.type) {
    case 'status': {
      const stageStarts = { ...state.stageStarts };
      if (stageStarts[event.stage] === undefined) stageStarts[event.stage] = now;
      return { ...state, stage: event.stage, position: event.position ?? null, stageStarts };
    }
    case 'section': {
      const sections: ReportSections = {
        ...state.sections,
        [event.section]: {
          status: event.status,
          ...(event.reason === undefined ? {} : { reason: event.reason }),
          ...(event.data === undefined ? {} : { data: event.data }),
        },
      };
      const arrived = state.arrived.includes(event.section)
        ? state.arrived
        : [...state.arrived, event.section];
      return { ...state, sections, arrived };
    }
    case 'done':
      return { ...state, done: { reportId: event.reportId, durationMs: event.durationMs } };
    case 'error':
      return { ...state, error: event.reason };
  }
}

/** Where each stage stands, for the progress list. */
export function stageRows(state: LiveState, now: number) {
  const current = state.stage === null ? -1 : STAGE_ORDER.indexOf(state.stage);
  return STAGE_ORDER.map((stage, i) => {
    const start = state.stageStarts[stage];
    const next = STAGE_ORDER.slice(i + 1)
      .map((s) => state.stageStarts[s])
      .find((t) => t !== undefined);
    const status: 'done' | 'current' | 'failed' | 'waiting' =
      i < current ? 'done' : i === current ? (state.error ? 'failed' : 'current') : 'waiting';
    const tookMs =
      start === undefined
        ? null
        : status === 'done' && next !== undefined
          ? next - start
          : now - start;
    return { stage, status, tookMs: status === 'waiting' ? null : tookMs };
  });
}
