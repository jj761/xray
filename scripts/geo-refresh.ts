import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Refreshes the CDN address range lists in packages/geo/data/cdn-ranges/ from each provider's
// published list. Each file keeps its source and fetch date in a header comment. Run by hand
// (pnpm geo:refresh) and commit the result; the scanner never downloads these at run time.

const out = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'packages',
  'geo',
  'data',
  'cdn-ranges',
);

interface Source {
  file: string;
  provider: string;
  urls: string[];
  parse: (bodies: string[]) => string[];
}

const lines = (body: string) =>
  body
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));

const SOURCES: Source[] = [
  {
    file: 'cloudflare.txt',
    provider: 'Cloudflare',
    urls: ['https://www.cloudflare.com/ips-v4', 'https://www.cloudflare.com/ips-v6'],
    parse: (bodies) => bodies.flatMap(lines),
  },
  {
    file: 'fastly.txt',
    provider: 'Fastly',
    urls: ['https://api.fastly.com/public-ip-list'],
    parse: ([body]) => {
      const json = JSON.parse(body ?? '{}') as { addresses?: string[]; ipv6_addresses?: string[] };
      return [...(json.addresses ?? []), ...(json.ipv6_addresses ?? [])];
    },
  },
  {
    file: 'cloudfront.txt',
    provider: 'Amazon CloudFront',
    urls: ['https://ip-ranges.amazonaws.com/ip-ranges.json'],
    parse: ([body]) => {
      const json = JSON.parse(body ?? '{}') as {
        prefixes?: Array<{ ip_prefix: string; service: string }>;
        ipv6_prefixes?: Array<{ ipv6_prefix: string; service: string }>;
      };
      return [
        ...(json.prefixes ?? []).filter((p) => p.service === 'CLOUDFRONT').map((p) => p.ip_prefix),
        ...(json.ipv6_prefixes ?? [])
          .filter((p) => p.service === 'CLOUDFRONT')
          .map((p) => p.ipv6_prefix),
      ];
    },
  },
];

const CIDR = /^[0-9a-f:.]+\/\d{1,3}$/i;

async function main(): Promise<void> {
  const date = new Date().toISOString().slice(0, 10);
  for (const source of SOURCES) {
    const bodies = await Promise.all(
      source.urls.map(async (url) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        return res.text();
      }),
    );
    const ranges = [...new Set(source.parse(bodies))].sort();
    const bad = ranges.filter((r) => !CIDR.test(r));
    if (bad.length > 0 || ranges.length === 0) {
      throw new Error(`${source.file}: unexpected entries ${bad.slice(0, 3).join(', ')}`);
    }
    const header = [
      `# ${source.provider} address ranges.`,
      ...source.urls.map((u) => `# Source: ${u}`),
      `# Fetched: ${date}. Refresh with pnpm geo:refresh.`,
    ];
    writeFileSync(join(out, source.file), [...header, ...ranges, ''].join('\n'));
    console.log(`${source.file}: ${ranges.length} ranges`);
  }
}

await main();
