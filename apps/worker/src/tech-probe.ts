import { CAPTURE_LIMITS, type TechProbe } from '@openhood/shared';
import { TECH_PROBE_SOURCE } from './dom-probe.js';

// Builds the probe call and checks its answer. The answer comes from the page, so nothing in
// it is trusted: only requested keys are kept, with the types the contract allows.

export interface ProbeRequest {
  paths: readonly string[];
  selectors: readonly string[];
}

export const EMPTY_PROBE: TechProbe = { globals: {}, selectors: {} };

/** The expression passed to page.evaluate. Paths and selectors come from validated rules. */
export function probeExpression(request: ProbeRequest): string {
  const input = {
    paths: request.paths.slice(0, CAPTURE_LIMITS.probePaths),
    selectors: request.selectors.slice(0, CAPTURE_LIMITS.probeSelectors),
    maxChars: CAPTURE_LIMITS.probeValueChars,
  };
  return `(${TECH_PROBE_SOURCE})(${JSON.stringify(input)})`;
}

export function sanitizeProbe(raw: unknown, request: ProbeRequest): TechProbe {
  const out: TechProbe = { globals: {}, selectors: {} };
  if (typeof raw !== 'object' || raw === null) return out;
  const { globals, selectors } = raw as { globals?: unknown; selectors?: unknown };
  if (typeof globals === 'object' && globals !== null) {
    for (const path of request.paths.slice(0, CAPTURE_LIMITS.probePaths)) {
      if (!Object.hasOwn(globals, path)) continue;
      const v = (globals as Record<string, unknown>)[path];
      if (typeof v === 'string' && v.length < CAPTURE_LIMITS.probeValueChars) out.globals[path] = v;
      else if (typeof v === 'number' && Number.isFinite(v)) out.globals[path] = v;
      else out.globals[path] = null;
    }
  }
  if (typeof selectors === 'object' && selectors !== null) {
    for (const css of request.selectors.slice(0, CAPTURE_LIMITS.probeSelectors)) {
      if (!Object.hasOwn(selectors, css)) continue;
      out.selectors[css] = (selectors as Record<string, unknown>)[css] === true;
    }
  }
  return out;
}
