import { readFixture } from './evaluate.js';

// pnpm exec tsx bench/detect/evidence.ts <site> [<site> ...]: prints a site's raw evidence for
// labeling (LABELING.md). It never runs the detection engine.

const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}...` : s);

function hostAndPath(url: string): [string, string] {
  try {
    const u = new URL(url);
    return [u.host, u.pathname];
  } catch {
    return [url, ''];
  }
}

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
      .filter(([k]) => !['date', 'content-length', 'etag', 'last-modified', 'expires'].includes(k))
      .map(([k, v]) => `${k}: ${cut(v, k === 'content-security-policy' ? 60 : 110)}`)
      .join(' | '),
  );
  const flags = new Map((f.extra?.cookies ?? []).map((c) => [c.name, c.domain]));
  console.log(
    'cookies:',
    s.cookies.map((c) => (flags.has(c) ? `${c}@${flags.get(c)}` : c)).join(', ') || '-',
  );
  console.log(
    'scripts:',
    s.scriptSrcs.map((u) => cut(u.replace(/^https?:\/\//, ''), 110)).join(' , ') || '-',
  );
  const links = (f.extra?.links ?? []).filter((l) =>
    /stylesheet|preconnect|dns-prefetch|preload|icon|manifest/i.test(l.rel),
  );
  console.log(
    'links:',
    links.map((l) => `${l.rel} ${cut(l.href.replace(/^https?:\/\//, ''), 90)}`).join(' , ') || '-',
  );
  const hosts = new Map<string, string[]>();
  for (const u of s.requestUrls) {
    const [h, p] = hostAndPath(u);
    const list = hosts.get(h) ?? [];
    list.push(p);
    hosts.set(h, list);
  }
  console.log('requests:');
  for (const [h, paths] of [...hosts].sort((a, b) => b[1].length - a[1].length)) {
    const sample = [...new Set(paths)].slice(0, h === own ? 4 : 2).map((p) => cut(p, 60));
    console.log(`  ${h} x${paths.length} ${sample.join(' ')}`);
  }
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
  const metaKeep =
    /generator|framework|powered|application-name|theme|platform|shopify|wix|next|nuxt|version/i;
  console.log(
    'meta:',
    s.meta
      .filter((m) => metaKeep.test(m.key) || metaKeep.test(m.content.slice(0, 40)))
      .map((m) => `${m.key}=${cut(m.content, 60)}`)
      .join(' | ') || '-',
  );
  console.log('dns:', s.dns.map((d) => `${d.type} ${cut(d.value, 70)}`).join(' | ') || '-');
  console.log('');
}

for (const site of process.argv.slice(2).filter((a) => a !== '--')) print(site);
