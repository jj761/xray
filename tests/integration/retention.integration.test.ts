import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, createPool, type Db } from '../../apps/api/src/db.js';
import { runMigrations } from '../../apps/api/src/migrate.js';
import { RETENTION_DAYS, purgeExpiredScans } from '../../apps/api/src/retention.js';
import { memoryStore, screenshotObjectKey } from '../../apps/api/src/storage.js';

// The 90 day deletion promised on the privacy page, against the real Postgres schema.

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgres://openhood:openhood_dev_only@127.0.0.1:5432/openhood_test';

const NOW = new Date();
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

let pool: ReturnType<typeof createPool>;
let db: Db;

async function addScan(id: string, created: Date, status: 'done' | 'failed' | 'running') {
  await db
    .insertInto('scans')
    .values({
      id,
      cache_key: `retention-${id}`,
      input_url: 'https://example.com/',
      status,
      client_ip_hash: 'h',
      created_at: created,
    })
    .execute();
  if (status === 'done') {
    await db
      .insertInto('reports')
      .values({
        scan_id: id,
        schema_version: 1,
        sections: JSON.stringify({}),
        grades: JSON.stringify({}),
        ruleset_version: 't',
      })
      .execute();
  }
}

beforeAll(async () => {
  pool = createPool(DATABASE_URL);
  db = createDb(pool);
  await runMigrations(pool);
});

afterAll(async () => {
  await db.deleteFrom('scans').where('cache_key', 'like', 'retention-%').execute();
  await pool.end();
});

beforeEach(async () => {
  await db.deleteFrom('scans').where('cache_key', 'like', 'retention-%').execute();
});

describe('report retention', () => {
  it('deletes finished scans older than 90 days with their reports and screenshots', async () => {
    const store = memoryStore();
    await addScan('retOld0001', daysAgo(RETENTION_DAYS + 1), 'done');
    await addScan('retOld0002', daysAgo(400), 'failed');
    await addScan('retNew0001', daysAgo(RETENTION_DAYS - 1), 'done');
    await addScan('retRun0001', daysAgo(400), 'running');
    for (const id of ['retOld0001', 'retNew0001']) {
      await store.put(screenshotObjectKey(id, 'desktop'), Buffer.from('x'), 'image/webp');
      await store.put(screenshotObjectKey(id, 'phone'), Buffer.from('x'), 'image/webp');
    }

    expect(await purgeExpiredScans({ db, store, now: () => NOW })).toBe(2);

    const left = await db
      .selectFrom('scans')
      .select('id')
      .where('cache_key', 'like', 'retention-%')
      .orderBy('id')
      .execute();
    expect(left.map((s) => s.id)).toEqual(['retNew0001', 'retRun0001']);
    const reports = await db
      .selectFrom('reports')
      .select('scan_id')
      .where('scan_id', 'in', ['retOld0001', 'retNew0001'])
      .execute();
    expect(reports.map((r) => r.scan_id)).toEqual(['retNew0001']);
    expect([...store.objects.keys()].sort()).toEqual([
      screenshotObjectKey('retNew0001', 'desktop'),
      screenshotObjectKey('retNew0001', 'phone'),
    ]);
  });

  it('does nothing when no scan is old enough', async () => {
    await addScan('retNew0002', daysAgo(1), 'done');
    expect(await purgeExpiredScans({ db, now: () => NOW })).toBe(0);
  });
});
