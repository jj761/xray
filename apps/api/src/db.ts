import { Kysely, PostgresDialect, type ColumnType, type Generated } from 'kysely';
import pg from 'pg';

/** jsonb columns are written as JSON text and read back as parsed values. */
type Json = ColumnType<unknown, string, string>;

export interface ScansTable {
  id: string;
  cache_key: string;
  input_url: string;
  final_url: string | null;
  status: 'queued' | 'running' | 'done' | 'failed';
  fail_reason: string | null;
  client_ip_hash: string;
  lighthouse_runs: number | null;
  created_at: Generated<Date>;
  finished_at: Date | null;
}

export interface ReportsTable {
  scan_id: string;
  schema_version: number;
  sections: Json;
  grades: Json;
  ruleset_version: string;
  created_at: Generated<Date>;
}

export interface DenylistTable {
  domain: string;
  reason: string;
  added_at: Generated<Date>;
}

export interface OptoutTable {
  id: Generated<number>;
  domain: string;
  email: string;
  note: string | null;
  created_at: Generated<Date>;
}

export interface Database {
  scans: ScansTable;
  reports: ReportsTable;
  denylist: DenylistTable;
  optout_requests: OptoutTable;
}

export type Db = Kysely<Database>;

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: 10 });
}

export function createDb(pool: pg.Pool): Db {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}
