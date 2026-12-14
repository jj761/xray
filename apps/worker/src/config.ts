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
  /** Time for the recording pass, both loads together (PLAN.md section 10.2: 25 s). */
  RECORD_BUDGET_MS: z.coerce.number().int().min(1000).default(25_000),
  /**
   * The Chrome sandbox. Always on in production; the switch exists only for a development
   * machine that cannot provide one, and production refuses to start with it off.
   */
  CHROME_SANDBOX: z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .default(true),
  /**
   * Chrome UX Report API key for real-user data. Optional: without it the Speed section says
   * that real-user data is not available.
   */
  CRUX_API_KEY: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined)),
  /**
   * Lighthouse runs per scan. 3 from the variance study (docs/benchmark.md): scores moved by more
   * than 10 points between runs on 60% of the sites.
   */
  LIGHTHOUSE_RUNS: z.coerce
    .number()
    .int()
    .refine((n) => n === 1 || n === 3, 'must be 1 or 3')
    .default(3),
  /**
   * Folder with the DB-IP Lite databases (pnpm geo:download). Empty: packages/geo/data/dbip.
   * Without them, addresses are still checked against the CDN lists but get no network or
   * location.
   */
  GEO_DB_DIR: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined)),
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
  if (parsed.data.NODE_ENV === 'production' && !parsed.data.CHROME_SANDBOX) {
    throw new Error('Refusing to start in production with the Chrome sandbox off');
  }
  return parsed.data;
}
