import type { Redis } from 'ioredis';

// Sliding window rate limiter (PLAN.md section 10.4). One Lua script checks every limit and
// records the request only when ALL of them pass, so a request refused by one limit does not
// use up budget in the others. The clock is passed in, so tests control time exactly.
//
// Window rule: an event at time t stops counting at t + windowMs. With a limit of N per
// window W, the (N+1)th event is refused until the oldest event is W milliseconds old.

const SCRIPT = `
local now = tonumber(ARGV[1])
local member = ARGV[2]
for i = 1, #KEYS do
  local window = tonumber(ARGV[3 + (i - 1) * 2])
  local limit = tonumber(ARGV[4 + (i - 1) * 2])
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now - window)
  if redis.call('ZCARD', KEYS[i]) >= limit then
    local oldest = redis.call('ZRANGE', KEYS[i], 0, 0, 'WITHSCORES')
    local retry = tonumber(oldest[2]) + window - now
    return {0, i, retry}
  end
end
for i = 1, #KEYS do
  local window = tonumber(ARGV[3 + (i - 1) * 2])
  redis.call('ZADD', KEYS[i], now, member)
  redis.call('PEXPIRE', KEYS[i], window)
end
return {1, 0, 0}
`;

export interface Limit {
  key: string;
  windowMs: number;
  limit: number;
}

export type RateResult =
  | { allowed: true }
  /** limitIndex is the 0 based position in the list passed to consume. */
  | { allowed: false; retryAfterMs: number; limitIndex: number };

type WithConsume = Redis & {
  openhoodRateLimit(
    keyCount: number,
    ...args: Array<string | number>
  ): Promise<[number, number, number]>;
};

export class RateLimiter {
  private readonly redis: WithConsume;

  constructor(redis: Redis) {
    redis.defineCommand('openhoodRateLimit', { lua: SCRIPT });
    this.redis = redis as WithConsume;
  }

  async consume(limits: Limit[], nowMs: number = Date.now()): Promise<RateResult> {
    const member = `${nowMs}-${Math.random().toString(36).slice(2, 10)}`;
    const args: Array<string | number> = [nowMs, member];
    for (const l of limits) args.push(l.windowMs, l.limit);
    const [ok, index, retry] = await this.redis.openhoodRateLimit(
      limits.length,
      ...limits.map((l) => l.key),
      ...args,
    );
    if (ok === 1) return { allowed: true };
    return { allowed: false, limitIndex: index - 1, retryAfterMs: Math.max(1, retry) };
  }
}
