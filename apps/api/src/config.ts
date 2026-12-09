import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().default('127.0.0.1'),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  DATABASE_URL: z.string().default('postgres://xray:xray_dev_only@127.0.0.1:5432/xray'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Scans allowed to wait in the queue. Over this the API answers 503 busy (rule S3). */
  MAX_WAITING: z.coerce.number().int().min(1).default(20),
  /** Fresh scans per day across all visitors. */
  DAILY_GLOBAL_LIMIT: z.coerce.number().int().min(1).default(2000),
  IP_LIMIT_10MIN: z.coerce.number().int().min(1).default(5),
  IP_LIMIT_DAY: z.coerce.number().int().min(1).default(30),
  /** Set true behind Caddy so the client address comes from X-Forwarded-For. */
  TRUST_PROXY: bool.default(false),
  /** Scans that can run at once across workers. Used only for the Retry-After estimate. */
  WORKER_SLOTS: z.coerce.number().int().min(1).default(2),
  MAX_SSE_CLIENTS: z.coerce.number().int().min(1).default(500),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${problems}`);
  }
  return parsed.data;
}
