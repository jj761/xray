// Number formatting for the report. Every number is shown with its unit (PLAN.md section 14.2).

/** Bytes as B, KB or MB, in base 1000 like Chrome DevTools. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  const mb = bytes / 1_000_000;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** Milliseconds as seconds with two decimals, for request timings: "0.70". */
export function secondsFine(ms: number): string {
  return (ms / 1000).toFixed(2);
}

/** Milliseconds as a short duration: "640 ms", "6.9 s", "71 s". */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  return s < 10 ? `${s.toFixed(1)} s` : `${Math.round(s)} s`;
}

/** Seconds until something, in words: "40 s", "4 min", "6 h 12 min". */
export function formatWait(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(s / 3600);
  const m = Math.round((s - h * 3600) / 60);
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A timestamp as "16 Dec 2026, 09:14 UTC". UTC, so everyone sharing a link sees the same. */
export function formatUtc(iso: string): string {
  const d = new Date(iso);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

/** How long ago, in whole units: "under an hour", "5 hours", "6 days". */
export function formatAge(fromIso: string, now: number): string {
  const hours = (now - new Date(fromIso).getTime()) / 3_600_000;
  if (hours < 1) return 'under an hour';
  if (hours < 48) {
    const h = Math.floor(hours);
    return `${h} hour${h === 1 ? '' : 's'}`;
  }
  return `${Math.floor(hours / 24)} days`;
}

/** Host name of a URL, or the text itself when it is not a URL. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** A URL without its scheme, for display: "cdn.example.com/app.js". */
export function withoutScheme(url: string): string {
  return url.replace(/^https?:\/\//, '');
}

/** Number of things with the right noun: "1 company", "14 companies". */
export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
