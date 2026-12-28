import {
  STREAM_FIELD,
  STREAM_MAX_LEN,
  STREAM_TTL_SECONDS,
  scanStreamKey,
  type ScanEvent,
} from '@openhood/shared';
import type { Redis } from 'ioredis';

/** Adds one event to the scan's stream and refreshes the stream's expiry. Returns the entry id. */
export async function appendEvent(redis: Redis, scanId: string, event: ScanEvent): Promise<string> {
  const key = scanStreamKey(scanId);
  const results = await redis
    .multi()
    .xadd(key, 'MAXLEN', '~', STREAM_MAX_LEN, '*', STREAM_FIELD, JSON.stringify(event))
    .expire(key, STREAM_TTL_SECONDS)
    .exec();
  const first = results?.[0];
  if (!first || first[0]) throw new Error('could not append scan event');
  return String(first[1]);
}

export interface StreamEntry {
  id: string;
  raw: string;
}

/**
 * Reads entries after `lastId`, waiting up to blockMs. Returns null when nothing arrived.
 * Must be called on a connection that is used for nothing else: a blocking read ties it up.
 */
export async function readEntries(
  conn: Redis,
  scanId: string,
  lastId: string,
  blockMs: number,
): Promise<StreamEntry[] | null> {
  const key = scanStreamKey(scanId);
  const reply = (await conn.xread('BLOCK', blockMs, 'STREAMS', key, lastId)) as Array<
    [string, Array<[string, string[]]>]
  > | null;
  if (!reply) return null;
  const entries: StreamEntry[] = [];
  for (const [, items] of reply) {
    for (const [id, fields] of items) {
      const at = fields.indexOf(STREAM_FIELD);
      entries.push({ id, raw: at === -1 ? '' : (fields[at + 1] ?? '') });
    }
  }
  return entries;
}

/** Stream ids look like "1700000000000-0". Anything else from a client is replaced by "0". */
export function sanitizeLastId(value: unknown): string {
  return typeof value === 'string' && /^\d{1,20}-\d{1,10}$/.test(value) ? value : '0';
}
