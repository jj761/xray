import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().default('127.0.0.1'),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  DATABASE_URL: z.string().default('postgres://openhood:openhood_dev_only@127.0.0.1:5432/openhood'),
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
  /** Object storage for screenshots. The defaults match the dev SeaweedFS in infra/. */
  S3_ENDPOINT: z.string().url().default('http://127.0.0.1:8333'),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('openhood'),
  S3_ACCESS_KEY_ID: z.string().default('openhood_dev_only'),
  S3_SECRET_ACCESS_KEY: z.string().default('openhood_dev_only'),
  /** Path style URLs (http://host/bucket/key). SeaweedFS needs it; R2 works either way. */
  S3_FORCE_PATH_STYLE: bool.default(true),
});

export type Config = z.infer<typeof EnvSchema>;

/** The throwaway credentials of the dev stack (infra/docker-compose.yml). */
const DEV_SECRET = 'openhood_dev_only';

/**
 * Settings that are fine on a laptop but wrong on the server: the dev stack's credentials, and
 * reading visitor addresses without the reverse proxy in front.
 */
export function productionProblems(config: Config): string[] {
  if (config.NODE_ENV !== 'production') return [];
  const problems: string[] = [];
  if (config.DATABASE_URL.includes(DEV_SECRET)) problems.push('DATABASE_URL uses the dev password');
  if (config.S3_ACCESS_KEY_ID === DEV_SECRET || config.S3_SECRET_ACCESS_KEY === DEV_SECRET) {
    problems.push('S3 credentials are the dev ones');
  }
  if (!config.TRUST_PROXY) problems.push('TRUST_PROXY must be true behind the reverse proxy');
  return problems;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${problems}`);
  }
  const problems = productionProblems(parsed.data);
  if (problems.length > 0) {
    throw new Error(`Refusing to start in production: ${problems.join('; ')}`);
  }
  return parsed.data;
}
