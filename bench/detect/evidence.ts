import { readFixture } from './evaluate.js';

// pnpm exec tsx bench/detect/evidence.ts <site> [<site> ...]: prints a site's raw evidence for
// labeling (LABELING.md). It never runs the detection engine.

const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}...` : s);
const noScheme = (u: string): string => u.replace(/^https?:\/\//, '');

function hostAndPath(url: string): [string, string] {
  try {
    const u = new URL(url);
    return [u.host, u.pathname];
  } catch {
    return [url, ''];
  }
}

/** URLs grouped by host: a count and a few sample paths each, the busiest hosts first. */
function byHost(urls: string[], own: string, ownSamples: number, otherSamples: number): string[] {
  const hosts = new Map<string, string[]>();
  for (const u of urls) {
    const [h, p] = hostAndPath(u);
    hosts.set(h, [...(hosts.get(h) ?? []), p]);
  }
  return [...hosts]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([h, paths]) => {
      const n = h === own ? ownSamples : otherSamples;
      const sample = [...new Set(paths)].slice(0, n).map((p) => cut(p, 60));
      return `  ${h} x${paths.length} ${sample.join(' ')}`;
    });
}

const SKIP_HEADERS = new Set(['date', 'content-length', 'etag', 'last-modified', 'expires', 'age']);
const META_KEEP =
  /generator|framework|powered|application-name|platform|shopify|wix|next|nuxt|version/i;

function print(site: string): void {
  const f = readFixture(site);
  if (!f) {
    console.log(`## ${site}: no fixture\n`);
    return;
  }
  console.log(
    `## ${site} ${f.url} -> ${f.finalUrl ?? '-'} [${f.status}${f.detail ? `: ${f.detail}` : ''}]`,
  );
  const s = f.snapshot;
  if (!s) {
    console.log('');
    return;
  }
  const own = hostAndPath(s.url)[0];
  console.log(
    'headers:',
    Object.entries(s.headers)
      .filter(([k]) => !SKIP_HEADERS.has(k))
      .map(([k, v]) => `${k}: ${cut(v, k === 'content-security-policy' ? 40 : 90)}`)
      .join(' | '),
  );
  const domains = new Map((f.extra?.cookies ?? []).map((c) => [c.name, c.domain]));
  console.log(
    'cookies:',
    s.cookies.map((c) => (domains.has(c) ? `${c}@${domains.get(c)}` : c)).join(', ') || '-',
  );
  console.log('scripts:');
  for (const line of byHost(s.scriptSrcs, own, 3, 2)) console.log(line);
  const links = (f.extra?.links ?? []).filter((l) => /stylesheet|icon|manifest/i.test(l.rel));
  console.log(
    'links:',
    [...new Set(links.map((l) => `${l.rel} ${cut(noScheme(l.href), 70)}`))]
      .slice(0, 8)
      .join(' , ') || '-',
  );
  console.log('requests:');
  for (const line of byHost(s.requestUrls, own, 3, 1)) console.log(line);
  console.log(
    'globals:',
    Object.entries(s.jsGlobals)
      .map(([k, v]) => (v === null ? k : `${k}=${cut(String(v), 40)}`))
      .join(', ') || '-',
  );
  console.log(
    'selectors:',
    Object.entries(s.selectors)
      .filter(([, v]) => v)
      .map(([k]) => k)
      .join(' , ') || '-',
  );
  console.log(
    'meta:',
    s.meta
      .filter((m) => META_KEEP.test(m.key) || META_KEEP.test(m.content.slice(0, 40)))
      .map((m) => `${m.key}=${cut(m.content, 60)}`)
      .join(' | ') || '-',
  );
  console.log('dns:', s.dns.map((d) => `${d.type} ${cut(d.value, 60)}`).join(' | ') || '-');
  console.log('');
}

for (const site of process.argv.slice(2).filter((a) => a !== '--')) print(site);
