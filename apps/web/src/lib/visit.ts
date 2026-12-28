// What a page passes to the next one across a full page load: the address typed for a scan, and
// that a report was opened from this browser's own scan (so it is not shown as "shared with you").
// Kept for this tab only.

function store(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function rememberUrl(scanId: string, url: string) {
  store()?.setItem(`openhood:url:${scanId}`, url);
}

export function recalledUrl(scanId: string): string | null {
  return store()?.getItem(`openhood:url:${scanId}`) ?? null;
}

export function rememberOwn(reportId: string) {
  store()?.setItem(`openhood:own:${reportId}`, '1');
}

export function isOwn(reportId: string): boolean {
  return store()?.getItem(`openhood:own:${reportId}`) === '1';
}
