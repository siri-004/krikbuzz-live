import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseConfig } from '../../src/config';
import {
  hashPassword,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
} from '../../src/middleware/auth';
import { toPublicUser, UserRecord } from '../../src/repositories/userRepository';

const TEST_SECRET = 'test-secret-key-that-is-at-least-32-chars-long';

describe('Auth utilities', () => {
  it('hashes passwords with unique salts and verifies correctly', async () => {
    const hash1 = await hashPassword('securepassword');
    const hash2 = await hashPassword('securepassword');

    assert.notEqual(hash1, 'securepassword');
    assert.notEqual(hash1, hash2);
    assert.equal(await verifyPassword('securepassword', hash1), true);
    assert.equal(await verifyPassword('wrongpassword', hash1), false);
  });

  it('signs and verifies HS256 JWT tokens with expected claims', () => {
    const user = {
      id: 'user-1',
      email: 'fan@example.com',
      name: 'Cricket Fan',
      role: 'fan' as const,
    };

    const token = signAccessToken(user, TEST_SECRET, '1h');
    const claims = verifyAccessToken(token, TEST_SECRET);

    assert.equal(claims.sub, user.id);
    assert.equal(claims.email, user.email);
    assert.equal(claims.name, user.name);
    assert.equal(claims.role, 'fan');
  });

  it('rejects tokens signed with a different secret or expired tokens', () => {
    const user = {
      id: 'user-2',
      email: 'admin@example.com',
      name: 'Match Admin',
      role: 'admin' as const,
    };

    const token = signAccessToken(user, TEST_SECRET, '1h');
    assert.throws(() => verifyAccessToken(token, 'completely-different-secret-value-1234'));

    const expired = signAccessToken(user, TEST_SECRET, '-1s');
    assert.throws(() => verifyAccessToken(expired, TEST_SECRET));
  });

  it('toPublicUser strips passwordHash and createdAt', () => {
    const record: UserRecord = {
      id: 'u-123',
      email: 'test@example.com',
      name: 'Test User',
      role: 'fan',
      passwordHash: '$2b$10$supersecrethash',
      createdAt: new Date(),
    };

    const pub = toPublicUser(record);
    assert.deepEqual(pub, {
      id: 'u-123',
      email: 'test@example.com',
      name: 'Test User',
      role: 'fan',
    });
    assert.equal('passwordHash' in pub, false);
    assert.equal('password_hash' in pub, false);
  });
});

describe('Config validation', () => {
  it('parses valid test configuration', () => {
    const cfg = parseConfig({
      NODE_ENV: 'test',
      JWT_SECRET: TEST_SECRET,
      PORT: '4000',
    });

    assert.equal(cfg.nodeEnv, 'test');
    assert.equal(cfg.port, 4000);
    assert.equal(cfg.demoMatchId, 'demo');
    assert.equal(cfg.simIntervalMs, 3000);
  });

  it('rejects missing or short JWT_SECRET', () => {
    assert.throws(() => parseConfig({ NODE_ENV: 'test' }), /JWT_SECRET/);
    assert.throws(
      () => parseConfig({ NODE_ENV: 'test', JWT_SECRET: 'short' }),
      /at least 16 characters/
    );
  });

  it('requires longer JWT_SECRET and DATABASE_URL in production', () => {
    assert.throws(
      () => parseConfig({ NODE_ENV: 'production', JWT_SECRET: 'sixteen-char-key' }),
      /32 characters/
    );
    assert.throws(
      () => parseConfig({ NODE_ENV: 'production', JWT_SECRET: TEST_SECRET }),
      /DATABASE_URL/
    );
  });
});
