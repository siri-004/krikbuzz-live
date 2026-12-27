import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Request, Response } from 'express';
import {
  createRateLimitMiddleware,
  SlidingWindowRateLimiter,
} from '../../src/middleware/rateLimit';

describe('SlidingWindowRateLimiter', () => {
  it('allows 5 requests per 10 seconds per user, blocks the 6th, and resets after window expiry', () => {
    let nowMs = 1_000_000;
    const limiter = new SlidingWindowRateLimiter({
      maxRequests: 5,
      windowMs: 10_000,
      now: () => nowMs,
    });

    for (let i = 1; i <= 5; i++) {
      const res = limiter.check('user-a');
      assert.equal(res.allowed, true);
      assert.equal(res.remaining, 5 - i);
      nowMs += 500;
    }

    // 6th request inside the same 10s window must be rejected.
    const blocked = limiter.check('user-a');
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1);

    // Different user has an independent window.
    const otherUser = limiter.check('user-b');
    assert.equal(otherUser.allowed, true);

    // Advance past the oldest request (at t=1_000_000 + 10_000 = 1_010_000).
    nowMs = 1_010_001;
    const afterExpiry = limiter.check('user-a');
    assert.equal(afterExpiry.allowed, true);
  });

  it('formats 429 error messages using the configured unit label', () => {
    const middleware = createRateLimitMiddleware({
      maxRequests: 1,
      windowMs: 60_000,
      unit: 'questions',
      keyFn: () => 'user-q',
    });

    let nextCalls = 0;
    let statusCode = 0;
    let body: { error?: string } | undefined;
    const req = {} as Request;
    const res = {
      setHeader() {},
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: { error?: string }) {
        body = payload;
        return this;
      },
    } as unknown as Response;

    middleware(req, res, () => {
      nextCalls += 1;
    });
    assert.equal(nextCalls, 1);

    middleware(req, res, () => {
      nextCalls += 1;
    });
    assert.equal(nextCalls, 1);
    assert.equal(statusCode, 429);
    assert.equal(body?.error, 'Rate limit exceeded: max 1 questions per 60 seconds.');
  });
});
