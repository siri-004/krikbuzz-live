import { NextFunction, Request, RequestHandler, Response } from 'express';

export interface SlidingWindowRateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  keyFn?: (req: Request) => string | undefined;
  now?: () => number;
  unit?: string;
}

/**
 * Single-instance sliding-window rate limiter.
 * Default chat requirement: max 5 messages per 10 seconds per user.
 * Note: For multi-instance horizontal scaling, replace the in-memory Map
 * with a Redis sorted-set or atomic Lua script.
 */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly now: () => number;

  constructor(options: SlidingWindowRateLimiterOptions) {
    this.maxRequests = options.maxRequests;
    this.windowMs = options.windowMs;
    this.now = options.now ?? (() => Date.now());
  }

  public check(key: string): { allowed: boolean; retryAfterSec: number; remaining: number } {
    const nowMs = this.now();
    const cutoff = nowMs - this.windowMs;

    let timestamps = this.buckets.get(key);
    if (!timestamps) {
      timestamps = [];
      this.buckets.set(key, timestamps);
    }

    while (timestamps.length > 0 && timestamps[0] <= cutoff) {
      timestamps.shift();
    }

    if (timestamps.length >= this.maxRequests) {
      const oldestInWindow = timestamps[0];
      const retryMs = Math.max(100, this.windowMs - (nowMs - oldestInWindow));
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil(retryMs / 1000)),
        remaining: 0,
      };
    }

    timestamps.push(nowMs);
    return {
      allowed: true,
      retryAfterSec: 0,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
    };
  }

  public pruneIdle(): void {
    const cutoff = this.now() - this.windowMs;
    for (const [key, timestamps] of this.buckets.entries()) {
      while (timestamps.length > 0 && timestamps[0] <= cutoff) {
        timestamps.shift();
      }
      if (timestamps.length === 0) {
        this.buckets.delete(key);
      }
    }
  }
}

export function createRateLimitMiddleware(
  options: SlidingWindowRateLimiterOptions
): RequestHandler {
  const limiter = new SlidingWindowRateLimiter(options);
  const keyFn = options.keyFn ?? ((req: Request) => req.user?.id ?? req.ip ?? 'anonymous');
  const unit = options.unit ?? 'requests';

  const cleanupTimer = setInterval(() => limiter.pruneIdle(), Math.max(30_000, options.windowMs * 3));
  cleanupTimer.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = keyFn(req) ?? 'anonymous';
    const result = limiter.check(key);

    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded: max ${options.maxRequests} ${unit} per ${Math.round(
          options.windowMs / 1000
        )} seconds.`,
      });
      return;
    }

    next();
  };
}
