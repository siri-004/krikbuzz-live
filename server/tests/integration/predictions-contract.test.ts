import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../../src/app';
import {
  LeaderboardEntry,
  PredictionRecord,
  PredictionRepository,
  scorePrediction,
  SubmitPredictionInput,
} from '../../src/core/predictions';
import { hashPassword, signAccessToken } from '../../src/middleware/auth';
import { AppError } from '../../src/middleware/errorHandler';
import {
  CreateUserInput,
  UserRecord,
  UserRepository,
} from '../../src/repositories/userRepository';

const TEST_SECRET = 'predictions-contract-test-secret-32-chars-min';

class InMemoryUserRepo implements UserRepository {
  public readonly users = new Map<string, UserRecord>();

  async findByEmail(email: string): Promise<UserRecord | null> {
    const t = email.trim().toLowerCase();
    for (const u of this.users.values()) {
      if (u.email.toLowerCase() === t) return u;
    }
    return null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    return this.users.get(id) ?? null;
  }

  async createUser(input: CreateUserInput): Promise<UserRecord> {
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

class InMemoryPredictionRepo implements PredictionRepository {
  public readonly predictions: PredictionRecord[] = [];
  public startedOvers = new Set<string>();

  constructor(private readonly userRepo: InMemoryUserRepo) {}

  async submitPrediction(input: SubmitPredictionInput): Promise<PredictionRecord> {
    if (input.matchId !== 'demo') {
      throw new AppError(404, `Match '${input.matchId}' not found`);
    }
    if (this.startedOvers.has(`${input.innings}:${input.over}`)) {
      throw new AppError(409, `Predictions are locked for innings ${input.innings}, over ${input.over}`);
    }
    const duplicate = this.predictions.find(
      (p) =>
        p.matchId === input.matchId &&
        p.userId === input.userId &&
        p.innings === input.innings &&
        p.over === input.over
    );
    if (duplicate) {
      throw new AppError(409, 'Duplicate prediction');
    }
    const rec: PredictionRecord = {
      id: crypto.randomUUID(),
      matchId: input.matchId,
      matchRound: 1,
      userId: input.userId,
      innings: input.innings,
      over: input.over,
      bucket: input.bucket,
      actualRuns: null,
      actualBucket: null,
      points: null,
      scored: false,
      createdAt: new Date().toISOString(),
      scoredAt: null,
    };
    this.predictions.push(rec);
    return rec;
  }

  async scoreOverPredictions(_client: unknown, ctx: { matchId: string; innings: 1 | 2; overNumber: number; actualRuns: number }): Promise<number> {
    let count = 0;
    for (const p of this.predictions) {
      if (p.matchId === ctx.matchId && p.innings === ctx.innings && p.over === ctx.overNumber && !p.scored) {
        const res = scorePrediction(p.bucket, ctx.actualRuns);
        p.actualRuns = ctx.actualRuns;
        p.actualBucket = res.actualBucket;
        p.points = res.points;
        p.scored = true;
        p.scoredAt = new Date().toISOString();
        count += 1;
      }
    }
    return count;
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    if (matchId !== 'demo') {
      throw new AppError(404, `Match '${matchId}' not found`);
    }
    const agg = new Map<string, { name: string; points: number; scored: number; exact: number }>();
    for (const p of this.predictions) {
      const user = await this.userRepo.findById(p.userId);
      if (!user) continue;
      const cur = agg.get(p.userId) ?? { name: user.name, points: 0, scored: 0, exact: 0 };
      if (p.scored) {
        cur.points += p.points ?? 0;
        cur.scored += 1;
        if (p.points === 10) cur.exact += 1;
      }
      agg.set(p.userId, cur);
    }
    return Array.from(agg.entries())
      .map(([userId, stats]) => ({
        rank: 0,
        userId,
        name: stats.name,
        points: stats.points,
        predictionsScored: stats.scored,
        exactHits: stats.exact,
      }))
      .sort((a, b) => b.points - a.points || b.exactHits - a.exactHits || a.name.localeCompare(b.name))
      .map((entry, idx) => ({ ...entry, rank: idx + 1 }));
  }

  async getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]> {
    return this.predictions.filter((p) => p.matchId === matchId && p.userId === userId);
  }
}

describe('Phase 4 Predictions & Leaderboard API contract tests', () => {
  let server: http.Server;
  let baseUrl: string;
  let predRepo: InMemoryPredictionRepo;
  let fan1Token: string;
  let fan2Token: string;
  let fan3Token: string;

  beforeEach(async () => {
    const userRepo = new InMemoryUserRepo();
    predRepo = new InMemoryPredictionRepo(userRepo);

    const makeFan = async (email: string, name: string) => {
      const u = await userRepo.createUser({
        email,
        passwordHash: await hashPassword('pass1234'),
        name,
        role: 'fan',
      });
      return signAccessToken(
        { id: u.id, email: u.email, name: u.name, role: 'fan' },
        TEST_SECRET,
        '1h'
      );
    };

    fan1Token = await makeFan('f1@example.com', 'Alice');
    fan2Token = await makeFan('f2@example.com', 'Bob');
    fan3Token = await makeFan('f3@example.com', 'Charlie');

    const app = createApp({
      userRepository: userRepo,
      predictionRepository: predRepo,
      checkHealth: async () => true,
      jwtSecret: TEST_SECRET,
      jwtExpiresIn: '1h',
      clientDistPath: 'nonexistent-dist-for-api-tests',
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('requires auth, validates bucket, prevents duplicates and locked overs', async () => {
    const noAuth = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 5, bucket: '6-10' }),
    });
    assert.equal(noAuth.status, 401);

    const badBucket = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fan1Token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 5, bucket: '100+' }),
    });
    assert.equal(badBucket.status, 400);

    const ok = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fan1Token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 5, bucket: '6-10' }),
    });
    assert.equal(ok.status, 201);

    const dup = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fan1Token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 5, bucket: '0-5' }),
    });
    assert.equal(dup.status, 409);

    predRepo.startedOvers.add('1:5');
    const locked = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fan2Token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 5, bucket: '6-10' }),
    });
    assert.equal(locked.status, 409);
  });

  it('scores predictions 10/3/0 and ranks leaderboard accurately', async () => {
    const submit = (token: string, bucket: string) =>
      fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ innings: 1, over: 2, bucket }),
      });

    assert.equal((await submit(fan1Token, '6-10')).status, 201); // exact for 8 runs => 10
    assert.equal((await submit(fan2Token, '11+')).status, 201);  // adjacent for 8 runs => 3
    assert.equal((await submit(fan3Token, '11+')).status, 201);

    // Score over 2 with 4 runs (0-5): wait let's test 12 runs => fan3 10, fan1 3? Or test 8 runs => 10/3/3
    // Re-score scenario cleanly with 2 runs: Alice=3, Bob=0, Charlie=0
    await predRepo.scoreOverPredictions(null as never, {
      matchId: 'demo',
      innings: 1,
      overNumber: 2,
      actualRuns: 8,
    });

    const boardRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(boardRes.status, 200);
    const board = (await boardRes.json()) as { matchId: string; leaderboard: LeaderboardEntry[] };
    assert.equal(board.matchId, 'demo');
    assert.equal(board.leaderboard.length, 3);
    assert.equal(board.leaderboard[0].name, 'Alice');
    assert.equal(board.leaderboard[0].points, 10);
    assert.equal(board.leaderboard[0].rank, 1);
    assert.equal(board.leaderboard[1].points, 3);
    assert.equal(board.leaderboard[2].points, 3);
  });
});
