// Page facts read from the DOM inside the page (PLAN.md section 7.2).
//
// This runs in the scanned page, which is hostile by assumption: it may have replaced built-in
// functions or made getters throw or loop. The probe only reads, checks the type of every
// value it keeps, truncates everything, and its run time is bounded by the scan's budget. A
// page that lies to it only distorts its own report.
//
// It is kept as source text because the worker is compiled without DOM types; the browser tests
// exercise it on real pages.

export const READ_DOM_SOURCE = `(limits) => {
  const s = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  const meta = [];
  for (const m of Array.from(document.querySelectorAll('meta')).slice(0, limits.metaTags)) {
    const key =
      m.getAttribute('name') ??
      m.getAttribute('property') ??
      m.getAttribute('http-equiv') ??
      (m.hasAttribute('charset') ? 'charset' : null);
    if (key === null) continue;
    meta.push({ key: s(key, 100), content: s(m.getAttribute('content') ?? m.getAttribute('charset'), 300) });
  }
  const scripts = Array.from(document.querySelectorAll('script'));
  return {
    title: s(document.title, 300),
    meta,
    scriptSrcs: scripts
      .map((e) => e.getAttribute('src'))
      .filter((v) => typeof v === 'string' && v !== '')
      .slice(0, limits.scriptSrcs)
      .map((v) => s(v, 500)),
    links: Array.from(document.querySelectorAll('link[href]'))
      .slice(0, limits.links)
      .map((l) => ({ rel: s(l.getAttribute('rel'), 100), href: s(l.getAttribute('href'), 500) })),
    inlineScripts: scripts.filter((e) => !e.hasAttribute('src')).length,
    html: s(document.documentElement ? document.documentElement.outerHTML : '', limits.textSnippetChars),
  };
}`;
