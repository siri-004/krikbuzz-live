import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../../src/app';
import { hashPassword, signAccessToken } from '../../src/middleware/auth';
import { AppError } from '../../src/middleware/errorHandler';
import {
  CreateUserInput,
  UserRecord,
  UserRepository,
} from '../../src/repositories/userRepository';

const TEST_SECRET = 'integration-test-secret-minimum-32-characters';

class InMemoryUserRepository implements UserRepository {
  public readonly users = new Map<string, UserRecord>();

  async findByEmail(email: string): Promise<UserRecord | null> {
    const target = email.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.email.toLowerCase() === target) {
        return user;
      }
    }
    return null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    return this.users.get(id) ?? null;
  }

  async createUser(input: CreateUserInput): Promise<UserRecord> {
    const existing = await this.findByEmail(input.email);
    if (existing) {
      throw new AppError(409, 'An account with this email already exists');
    }
    const record: UserRecord = {
      id: crypto.randomUUID(),
      email: input.email.trim().toLowerCase(),
      passwordHash: input.passwordHash,
      name: input.name.trim(),
      role: input.role,
      createdAt: new Date(),
    };
    this.users.set(record.id, record);
    return record;
  }
}

describe('Phase 1 API contract tests (in-memory repository)', () => {
  let server: http.Server;
  let baseUrl: string;
  let repo: InMemoryUserRepository;
  let dbHealthy: boolean;

  beforeEach(async () => {
    repo = new InMemoryUserRepository();
    dbHealthy = true;

    const app = createApp({
      userRepository: repo,
      checkHealth: async () => dbHealthy,
      jwtSecret: TEST_SECRET,
      jwtExpiresIn: '1h',
      clientDistPath: 'nonexistent-dist-for-api-tests',
      mountAdditionalApiRoutes: (apiRouter, auth) => {
        apiRouter.post(
          '/test-admin-only',
          auth.requireAuth,
          auth.requireRole('admin'),
          (req, res) => {
            res.json({ ok: true, role: req.user?.role });
          }
        );
      },
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('GET /api/health returns exact { status: "ok" } when healthy and 503 when unhealthy', async () => {
    const okRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { status: 'ok' });

    dbHealthy = false;
    const errRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(errRes.status, 503);
    assert.deepEqual(await errRes.json(), { status: 'error' });
  });

  it('POST /api/auth/signup creates fan, ignores injected role, and never leaks password hash', async () => {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'Fan@Example.com',
        password: 'securepassword',
        name: 'Cricket Fan',
        role: 'admin',
      }),
    });

    assert.equal(res.status, 201);
    const body = (await res.json()) as { token: string; user: Record<string, unknown> };
    assert.equal(typeof body.token, 'string');
    assert.ok(body.token.length > 20);
    assert.equal(body.user.email, 'fan@example.com');
    assert.equal(body.user.name, 'Cricket Fan');
    assert.equal(body.user.role, 'fan');
    assert.equal('password' in body.user, false);
    assert.equal('passwordHash' in body.user, false);
    assert.equal('password_hash' in body.user, false);
  });

  it('POST /api/auth/signup rejects case-insensitive duplicate email with 409', async () => {
    const payload = {
      email: 'fan@example.com',
      password: 'securepassword',
      name: 'Cricket Fan',
    };

    const first = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(first.status, 201);

    const dup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload, email: 'FAN@EXAMPLE.COM' }),
    });
    assert.equal(dup.status, 409);
  });

  it('POST /api/auth/signup returns 400 on invalid input and malformed JSON', async () => {
    const badBody = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email', password: '123', name: '' }),
    });
    assert.equal(badBody.status, 400);

    const badJson = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);
  });

  it('rejects oversized JSON bodies with 413', async () => {
    const oversized = JSON.stringify({
      email: 'big@example.com',
      password: 'securepassword',
      name: 'A'.repeat(70_000),
    });

    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: oversized,
    });
    assert.equal(res.status, 413);
  });

  it('POST /api/auth/login succeeds with valid credentials and returns identical 401 on failures', async () => {
    await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'fan@example.com',
        password: 'securepassword',
        name: 'Cricket Fan',
      }),
    });

    const ok = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'fan@example.com',
        password: 'securepassword',
      }),
    });
    assert.equal(ok.status, 200);
    const okBody = (await ok.json()) as { token: string; user: Record<string, unknown> };
    assert.equal(typeof okBody.token, 'string');
    assert.equal(okBody.user.role, 'fan');
    assert.equal('passwordHash' in okBody.user, false);

    const wrongPwd = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'fan@example.com',
        password: 'wrongpassword',
      }),
    });
    assert.equal(wrongPwd.status, 401);
    const wrongPwdBody = (await wrongPwd.json()) as { error: string };

    const unknownEmail = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'nobody@example.com',
        password: 'wrongpassword',
      }),
    });
    assert.equal(unknownEmail.status, 401);
    const unknownEmailBody = (await unknownEmail.json()) as { error: string };

    assert.equal(wrongPwdBody.error, unknownEmailBody.error);
  });

  it('enforces Bearer JWT and live server-side role checks on admin routes', async () => {
    const admin = await repo.createUser({
      email: 'admin@example.com',
      passwordHash: await hashPassword('adminpass123'),
      name: 'Match Admin',
      role: 'admin',
    });
    const fan = await repo.createUser({
      email: 'fan@example.com',
      passwordHash: await hashPassword('fanpass123'),
      name: 'Cricket Fan',
      role: 'fan',
    });

    const adminToken = signAccessToken(
      { id: admin.id, email: admin.email, name: admin.name, role: 'admin' },
      TEST_SECRET,
      '1h'
    );
    const fanToken = signAccessToken(
      { id: fan.id, email: fan.email, name: fan.name, role: 'fan' },
      TEST_SECRET,
      '1h'
    );

    const noAuth = await fetch(`${baseUrl}/api/test-admin-only`, { method: 'POST' });
    assert.equal(noAuth.status, 401);

    const badToken = await fetch(`${baseUrl}/api/test-admin-only`, {
      method: 'POST',
      headers: { authorization: 'Bearer invalid.token.here' },
    });
    assert.equal(badToken.status, 401);

    const asFan = await fetch(`${baseUrl}/api/test-admin-only`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fanToken}` },
    });
    assert.equal(asFan.status, 403);

    const asAdmin = await fetch(`${baseUrl}/api/test-admin-only`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(asAdmin.status, 200);
    assert.deepEqual(await asAdmin.json(), { ok: true, role: 'admin' });

    // Downgrade persisted role and verify the stale admin token is immediately blocked.
    repo.users.set(admin.id, { ...admin, role: 'fan' });
    const downgraded = await fetch(`${baseUrl}/api/test-admin-only`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(downgraded.status, 403);
  });

  it('returns JSON 404 for unknown /api routes', async () => {
    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'API route not found' });
  });
});
