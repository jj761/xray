import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

// Downloads the DB-IP Lite databases (IP to ASN, IP to City; CC BY 4.0, https://db-ip.com) into
// packages/geo/data/dbip/, which git ignores. DB-IP publishes one file per month; the newest
// one available is used. Run by hand (pnpm geo:download) and in the server image build.

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'geo', 'data', 'dbip');
const KINDS = ['asn', 'city'] as const;

function months(): string[] {
  const now = new Date();
  return [0, 1].map((back) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    return d.toISOString().slice(0, 7);
  });
}

async function download(kind: (typeof KINDS)[number]): Promise<string> {
  for (const month of months()) {
    const url = `https://download.db-ip.com/free/dbip-${kind}-lite-${month}.mmdb.gz`;
    const res = await fetch(url);
    if (res.status === 404) continue;
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const mmdb = gunzipSync(Buffer.from(await res.arrayBuffer()));
    const target = join(out, `dbip-${kind}-lite.mmdb`);
    writeFileSync(`${target}.tmp`, mmdb);
    renameSync(`${target}.tmp`, target);
    return `${kind}: ${month}, ${(mmdb.length / 1e6).toFixed(1)} MB`;
  }
  throw new Error(`no DB-IP ${kind} file for ${months().join(' or ')}`);
}

mkdirSync(out, { recursive: true });
for (const kind of KINDS) console.log(await download(kind));
writeFileSync(
  join(out, 'SOURCE.txt'),
  `DB-IP Lite databases from https://db-ip.com, licensed CC BY 4.0.\nDownloaded ${new Date().toISOString().slice(0, 10)} by pnpm geo:download.\n`,
);
