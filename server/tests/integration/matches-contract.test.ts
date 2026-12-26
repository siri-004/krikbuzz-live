import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../../src/app';
import {
  CommittedBallEvent,
  MatchRepository,
  MatchSummary,
} from '../../src/core/ballService';
import {
  applyDelivery,
  BallRecord,
  buildScoreboard,
  DeliveryOutcome,
  deriveNextDeliveryState,
  MatchMeta,
} from '../../src/core/scoring';
import { hashPassword, signAccessToken } from '../../src/middleware/auth';
import { AppError } from '../../src/middleware/errorHandler';
import {
  CreateUserInput,
  UserRecord,
  UserRepository,
} from '../../src/repositories/userRepository';

const TEST_SECRET = 'matches-contract-test-secret-at-least-32-chars';

class InMemoryUserRepo implements UserRepository {
  private readonly users = new Map<string, UserRecord>();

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

class InMemoryMatchRepo implements MatchRepository {
  private match: MatchMeta = {
    id: 'demo',
    title: 'Coastal Strikers vs Deccan Mavericks',
    teamA: 'Coastal Strikers',
    teamB: 'Deccan Mavericks',
    status: 'live',
    maxOvers: 10,
    matchRound: 1,
    currentInnings: 1,
    currentOver: 1,
    lastSeq: 0,
    teamARoster: Array.from({ length: 11 }, (_, i) => `A${i + 1}`),
    teamBRoster: Array.from({ length: 11 }, (_, i) => `B${i + 1}`),
  };
  private readonly balls: BallRecord[] = [];

  async listMatches(): Promise<MatchSummary[]> {
    const lastBall = this.balls.at(-1) ?? null;
    const scoreboard = buildScoreboard({
      match: this.match,
      matchRound: this.match.matchRound,
      innings: lastBall ? lastBall.innings : 1,
      runs: lastBall ? lastBall.scoreRuns : 0,
      wickets: lastBall ? lastBall.scoreWickets : 0,
      legalBalls: lastBall ? lastBall.scoreLegalBalls : 0,
      target: null,
      striker: lastBall?.striker ?? 'A1',
      nonStriker: lastBall?.nonStriker ?? 'A2',
      bowler: lastBall?.bowler ?? 'B11',
      currentOverHasBall: Boolean(lastBall && !(lastBall.isLegal && lastBall.legalBallInOver === 6)),
      currentOver: this.match.currentOver,
      inningsComplete: false,
      matchComplete: false,
    });
    return [{ ...this.match, scoreboard }];
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallRecord[]> {
    if (matchId !== this.match.id) {
      throw new AppError(404, `Match '${matchId}' not found`);
    }
    return this.balls.filter((b) => b.seq > sinceSeq).sort((a, b) => a.seq - b.seq);
  }

  async simulateNextBall(
    matchId: string,
    overrideOutcome?: DeliveryOutcome
  ): Promise<CommittedBallEvent> {
    if (matchId !== this.match.id) {
      throw new AppError(404, `Match '${matchId}' not found`);
    }
    const lastBall = this.balls.at(-1) ?? null;
    const state = deriveNextDeliveryState({
      match: this.match,
      lastBallInRound: lastBall,
      innings1TotalRuns: null,
      dismissedBattersInInnings: this.balls
        .filter((b) => b.isWicket && b.dismissedBatter)
        .map((b) => b.dismissedBatter!),
    });
    const outcome = overrideOutcome ?? { runsBat: 1, extraType: 'none', isWicket: false };
    const result = applyDelivery(this.match, state, outcome);
    const nextSeq = this.match.lastSeq + 1;
    const record: BallRecord = {
      ...result.ball,
      seq: nextSeq,
      commentary: null,
      commentarySource: 'pending',
      createdAt: new Date().toISOString(),
    };
    this.balls.push(record);
    this.match = {
      ...this.match,
      lastSeq: nextSeq,
      matchRound: result.ball.matchRound,
      currentInnings: result.nextInnings,
      currentOver: result.nextOver,
    };
    return {
      ball: record,
      scoreboard: result.scoreboard,
      overCompleted: result.overCompleted,
      inningsCompleted: result.inningsCompleted,
      matchCompleted: result.matchCompleted,
    };
  }

  async pruneOldBalls(): Promise<number> {
    return 0;
  }
}

describe('Phase 2 Matches & Simulate API contract tests', () => {
  let server: http.Server;
  let baseUrl: string;
  let fanToken: string;
  let adminToken: string;

  beforeEach(async () => {
    const userRepo = new InMemoryUserRepo();
    const matchRepo = new InMemoryMatchRepo();

    const admin = await userRepo.createUser({
      email: 'admin@krikbuzz.local',
      passwordHash: await hashPassword('adminpass123'),
      name: 'Admin',
      role: 'admin',
    });
    const fan = await userRepo.createUser({
      email: 'fan@krikbuzz.local',
      passwordHash: await hashPassword('fanpass123'),
      name: 'Fan',
      role: 'fan',
    });

    adminToken = signAccessToken(
      { id: admin.id, email: admin.email, name: admin.name, role: 'admin' },
      TEST_SECRET,
      '1h'
    );
    fanToken = signAccessToken(
      { id: fan.id, email: fan.email, name: fan.name, role: 'fan' },
      TEST_SECRET,
      '1h'
    );

    const app = createApp({
      userRepository: userRepo,
      matchRepository: matchRepo,
      checkHealth: async () => true,
      jwtSecret: TEST_SECRET,
      jwtExpiresIn: '1h',
      clientDistPath: 'nonexistent-dist-for-api-tests',
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it('GET /api/matches returns demo match with scoreboard', async () => {
    const res = await fetch(`${baseUrl}/api/matches`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { matches: MatchSummary[] };
    assert.equal(body.matches.length, 1);
    assert.equal(body.matches[0].id, 'demo');
    assert.equal(body.matches[0].scoreboard.overs, '0.0');
    assert.equal(body.matches[0].scoreboard.runRate, 0);
  });

  it('POST /api/matches/demo/simulate enforces admin-only role server-side', async () => {
    const noAuth = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
    assert.equal(noAuth.status, 401);

    const asFan = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${fanToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ role: 'admin' }),
    });
    assert.equal(asFan.status, 403);

    const asAdmin = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ runsBat: 4, extraType: 'none', isWicket: false }),
    });
    assert.equal(asAdmin.status, 200);
    const body = (await asAdmin.json()) as {
      ball: BallRecord;
      scoreboard: { runs: number; overs: string };
    };
    assert.equal(body.ball.seq, 1);
    assert.equal(body.ball.runsBat, 4);
    assert.equal(body.scoreboard.runs, 4);
    assert.equal(body.scoreboard.overs, '0.1');
  });

  it('GET /api/matches/:id/balls?since=<seq> preserves ordering and validates inputs', async () => {
    // Generate 3 balls (seq 1, 2, 3)
    for (const runsBat of [1, 4, 6]) {
      const r = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ runsBat, extraType: 'none', isWicket: false }),
      });
      assert.equal(r.status, 200);
    }

    const allRes = await fetch(`${baseUrl}/api/matches/demo/balls`);
    assert.equal(allRes.status, 200);
    const allBody = (await allRes.json()) as { balls: BallRecord[] };
    assert.deepEqual(
      allBody.balls.map((b) => b.seq),
      [1, 2, 3]
    );

    const sinceRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=1`);
    assert.equal(sinceRes.status, 200);
    const sinceBody = (await sinceRes.json()) as { balls: BallRecord[] };
    assert.deepEqual(
      sinceBody.balls.map((b) => b.seq),
      [2, 3]
    );

    const badSince1 = await fetch(`${baseUrl}/api/matches/demo/balls?since=abc`);
    assert.equal(badSince1.status, 400);

    const badSince2 = await fetch(`${baseUrl}/api/matches/demo/balls?since=-5`);
    assert.equal(badSince2.status, 400);

    const missingMatch = await fetch(`${baseUrl}/api/matches/unknown/balls?since=0`);
    assert.equal(missingMatch.status, 404);
  });

  it('rejects invalid override payloads on /simulate with 400', async () => {
    const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ runsBat: 99, extraType: 'teleport' }),
    });
    assert.equal(res.status, 400);
  });
});
