import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it } from 'node:test';
import WebSocket from 'ws';
import { AskMatchService } from '../../src/ai/askMatch';
import { CommentaryWorker } from '../../src/ai/commentary';
import { buildMatchFactSheet, FactSheetRepository } from '../../src/ai/factSheet';
import { LlmClient } from '../../src/ai/llmClient';
import { createApp } from '../../src/app';
import { InMemoryEventBus, toBallWsEvent } from '../../src/core/eventBus';
import { BallRecord, buildScoreboard, MatchMeta } from '../../src/core/scoring';
import { WsHub } from '../../src/core/wsHub';
import { AppError } from '../../src/middleware/errorHandler';
import { UserRepository } from '../../src/repositories/userRepository';

const TEST_SECRET = 'ai-contract-test-secret-minimum-32-chars';

const MATCH_META: MatchMeta = {
  id: 'demo',
  title: 'Mumbai Meteors vs Bengaluru Blazers',
  teamA: 'Mumbai Meteors',
  teamB: 'Bengaluru Blazers',
  status: 'live',
  maxOvers: 10,
  matchRound: 1,
  currentInnings: 1,
  currentOver: 1,
  lastSeq: 1,
  teamARoster: ['Aarav Sharma', 'Rohan Mehta'],
  teamBRoster: ['Vikram Rao', 'Siddharth Iyer'],
};

const BALL_1: BallRecord = {
  id: 'b1',
  matchId: 'demo',
  seq: 1,
  matchRound: 1,
  innings: 1,
  overNumber: 1,
  ballInOver: 1,
  legalBallInOver: 1,
  striker: 'Aarav Sharma',
  nonStriker: 'Rohan Mehta',
  bowler: 'Vikram Rao',
  runsBat: 4,
  runsExtras: 0,
  totalRuns: 4,
  extraType: 'none',
  isLegal: true,
  isWicket: false,
  wicketType: null,
  dismissedBatter: null,
  scoreRuns: 4,
  scoreWickets: 0,
  scoreLegalBalls: 1,
  overs: '0.1',
  runRate: 24,
  commentary: null,
  commentarySource: 'pending',
  createdAt: new Date().toISOString(),
};

describe('Phase 6 Ask the Match contract & non-blocking commentary tests', () => {
  let server: http.Server;
  let baseUrl: string;
  let wsUrl: string;
  let eventBus: InMemoryEventBus;
  let wsHub: WsHub;
  let llmCalls: number;
  let commentaryWorker: CommentaryWorker;

  beforeEach(async () => {
    llmCalls = 0;
    eventBus = new InMemoryEventBus();

    const userRepo: UserRepository = {
      async findByEmail() { return null; },
      async findById() { return null; },
      async createUser() { throw new Error('unused'); },
    };

    const factSheetRepo: FactSheetRepository = {
      async getMatchFactSheet(matchId: string) {
        if (matchId !== 'demo') throw new AppError(404, `Match '${matchId}' not found`);
        return buildMatchFactSheet(MATCH_META, [BALL_1]);
      },
    };

    const slowLlm: LlmClient = {
      isConfigured: true,
      async generateText(req) {
        llmCalls += 1;
        if (req.jsonMode) {
          return {
            text: JSON.stringify({
              status: 'answered',
              answer: 'Aarav Sharma is the top scorer with 4 runs off 1 ball.',
            }),
            provider: 'gemini',
            model: 'fake',
          };
        }
        // Intentionally slow commentary call to verify live ball delivery is NOT blocked!
        await new Promise((r) => setTimeout(r, 250));
        return {
          text: 'Aarav Sharma strikes four runs off Vikram Rao.',
          provider: 'gemini',
          model: 'fake',
        };
      },
    };

    const askMatchService = new AskMatchService(factSheetRepo, slowLlm, 2000);
    const app = createApp({
      userRepository: userRepo,
      askMatchService,
      checkHealth: async () => true,
      jwtSecret: TEST_SECRET,
      jwtExpiresIn: '1h',
      clientDistPath: 'nonexistent-dist-for-api-tests',
    });

    server = http.createServer(app);
    wsHub = new WsHub(server, eventBus, {
      async getBallsSince() { return []; },
    });
    commentaryWorker = new CommentaryWorker(
      slowLlm,
      { async updateBallCommentary() { return true; } },
      eventBus,
      { getActiveClientCount: (id) => wsHub.getActiveClientCount(id) }
    );

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`;
  });

  afterEach(async () => {
    commentaryWorker.stop();
    await commentaryWorker.drain();
    await wsHub.close();
    await eventBus.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('satisfies POST /api/matches/:id/ask contract, validation, 404, and refusal without calling LLM', async () => {
    const shortQ = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'hi' }),
    });
    assert.equal(shortQ.status, 400);

    const missingMatch = await fetch(`${baseUrl}/api/matches/unknown/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    assert.equal(missingMatch.status, 404);

    const refused = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'Who will win this match?' }),
    });
    assert.equal(refused.status, 200);
    const refusedJson = (await refused.json()) as { answer: string; status: string; source: string };
    assert.equal(refusedJson.status, 'unsupported');
    assert.equal(refusedJson.source, 'refusal');
    assert.equal(llmCalls, 0);

    const ok = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    assert.equal(ok.status, 200);
    const okJson = (await ok.json()) as { answer: string; status: string; grounded: boolean };
    assert.equal(okJson.status, 'answered');
    assert.equal(okJson.grounded, true);
    assert.match(okJson.answer, /Aarav Sharma.*4/);
    assert.equal(llmCalls, 1);
  });

  it('delivers ball WS event immediately before slow async AI commentary finishes', async () => {
    const events: Array<{ type: string; ts: number; source?: string; commentary?: string }> = [];
    const ws = new WebSocket(wsUrl);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as { type: string; source?: string; commentary?: string };
      events.push({ ...msg, ts: Date.now() });
    });
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    await new Promise((r) => setTimeout(r, 40));

    const startTs = Date.now();
    const scoreboard = buildScoreboard({
      match: MATCH_META,
      matchRound: 1,
      innings: 1,
      runs: 4,
      wickets: 0,
      legalBalls: 1,
      target: null,
      striker: BALL_1.striker,
      nonStriker: BALL_1.nonStriker,
      bowler: BALL_1.bowler,
      currentOverHasBall: true,
      currentOver: 1,
      inningsComplete: false,
      matchComplete: false,
    });

    eventBus.publish('demo', toBallWsEvent({
      ball: BALL_1,
      scoreboard,
      overCompleted: false,
      inningsCompleted: false,
      matchCompleted: false,
    }));
    commentaryWorker.enqueue(BALL_1);

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'ball');
    assert.ok(events[0].ts - startTs < 100, 'Ball event must not wait for 250ms LLM commentary');

    await commentaryWorker.drain();
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(events.length, 2);
    assert.equal(events[1].type, 'commentary');
    assert.equal(events[1].source, 'ai');
    assert.match(events[1].commentary ?? '', /four runs/i);

    ws.close();
  });
});
