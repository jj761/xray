// Shared by the k6 scenarios (PLAN.md section 13.2). Runs inside the grafana/k6 container
// against the load-test API; every target is a synthetic site on the private farm network.
import http from 'k6/http';
import { sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

export const API = __ENV.API_URL || 'http://load-api:3001';

export const SITES = ['light', 'heavy', 'slow', 'hang', 'huge', 'crash', 'redirects'];

// One trend per stage, in the order the worker reports them. A stage lasts from its own
// status event to the next status event (or the end of the scan).
export const STAGES = ['queued', 'intake', 'quick', 'recording', 'lighthouse', 'analyzing'];

const e2e = new Trend('scan_e2e_ms', true);
const serverDuration = new Trend('scan_server_ms', true);
const stageTrends = Object.fromEntries(STAGES.map((s) => [s, new Trend(`stage_${s}_ms`, true)]));
// Every request ends in exactly one outcome: done, error:<reason>, or the POST's refusal.
export const outcomes = new Counter('scan_outcomes');

export const siteUrl = (site) => `http://${site}.farm.test/`;

export function pickSite() {
  return SITES[Math.floor(Math.random() * SITES.length)];
}

/**
 * Submits one forced scan. Returns the scan id, or undefined when the API refused it. The burst
 * passes backoff false: it measures refusals, not a client's patience.
 */
export function submit(site, backoff = true) {
  const res = http.post(`${API}/api/scans`, JSON.stringify({ url: siteUrl(site), force: true }), {
    headers: { 'content-type': 'application/json' },
    tags: { name: 'POST /api/scans' },
  });
  if (res.status === 202) return res.json('scanId');
  let reason = `http_${res.status}`;
  try {
    reason = res.json('reason') || reason;
  } catch {
    // A body that is not JSON keeps the status code as its reason.
  }
  outcomes.add(1, { outcome: `refused:${reason}`, site });
  // A refused client waits as the API asks (Retry-After), as the web app does, instead of
  // asking again at once. Capped so a level of the ramp still sees its clients come back.
  if (backoff) sleep(Math.min(30, Number(res.headers['Retry-After']) || 5));
  return undefined;
}

/** Splits an event stream body into frames: the server time (stream id) and the event. */
export function parseFrames(body) {
  const frames = [];
  for (const block of String(body || '').split('\n\n')) {
    const id = /^id: (\d+)-\d+$/m.exec(block);
    const data = /^data: (.+)$/m.exec(block);
    if (!id || !data) continue;
    frames.push({ at: Number(id[1]), event: JSON.parse(data[1]) });
  }
  return frames;
}

/** Stage durations from the frames, by the server's own timestamps. */
export function stageDurations(frames) {
  const marks = frames.filter((f) => f.event.type === 'status');
  const end = frames.find((f) => f.event.type === 'done' || f.event.type === 'error');
  const out = {};
  marks.forEach((m, i) => {
    const next = marks[i + 1] || end;
    if (next) out[m.event.stage] = next.at - m.at;
  });
  return out;
}

/** A whole scan: submit, then read its event stream to the end. */
export function scanOnce(site) {
  const started = Date.now();
  const scanId = submit(site);
  if (!scanId) return;
  const res = http.get(`${API}/api/scans/${scanId}/events`, {
    timeout: '180s',
    tags: { name: 'GET /api/scans/:id/events' },
  });
  const frames = parseFrames(res.body);
  const end = frames.find((f) => f.event.type === 'done' || f.event.type === 'error');
  if (!end) {
    outcomes.add(1, { outcome: `stream_ended_early:${res.status}`, site });
    return;
  }
  e2e.add(Date.now() - started, { site });
  for (const [stage, ms] of Object.entries(stageDurations(frames))) {
    if (stageTrends[stage]) stageTrends[stage].add(ms, { site });
  }
  if (end.event.type === 'done') {
    serverDuration.add(end.event.durationMs, { site });
    outcomes.add(1, { outcome: 'done', site });
  } else {
    outcomes.add(1, { outcome: `error:${end.event.reason}`, site });
  }
}

/** The summary each scenario writes next to its raw CSV. */
export function summaryWriter(name) {
  return (data) => ({
    [`${__ENV.OUT_DIR || '/results'}/${name}-summary.json`]: JSON.stringify(data, null, 2),
    stdout: `${name}: ${data.metrics.iterations ? data.metrics.iterations.values.count : 0} iterations\n`,
  });
}
