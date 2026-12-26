import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SlidingWindowRateLimiter } from '../../src/middleware/rateLimit';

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
});
