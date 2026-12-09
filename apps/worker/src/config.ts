import { z } from 'zod';

// The worker deliberately has no database settings: if Chrome were ever compromised it could
// not reach Postgres or object storage keys (PLAN.md section 5). It talks to Redis only.
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Scans one worker process runs at once. */
  SCAN_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  /** Hard limit for one scan (PLAN.md section 10.2). */
  SCAN_DEADLINE_MS: z.coerce.number().int().min(1000).default(60_000),
  /** Shown in the scanner User-Agent so site owners can find the policy page. */
  SCANNER_DOMAIN: z.string().default('localhost'),
});

export type WorkerConfig = z.infer<typeof EnvSchema>;

export function loadWorkerConfig(
  env: Record<string, string | undefined> = process.env,
): WorkerConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid worker configuration: ${problems}`);
  }
  return parsed.data;
}
