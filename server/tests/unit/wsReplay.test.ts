import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import WebSocket from 'ws';
import { BallWsEvent, InMemoryEventBus } from '../../src/core/eventBus';
import { BallRecord, ScoreboardSnapshot } from '../../src/core/scoring';
import { WsHub } from '../../src/core/wsHub';
import { AppError } from '../../src/middleware/errorHandler';

function makeBall(seq: number): BallRecord {
  return {
    matchId: 'demo',
    seq,
    matchRound: 1,
    innings: 1,
    overNumber: Math.floor((seq - 1) / 6) + 1,
    ballInOver: ((seq - 1) % 6) + 1,
    legalBallInOver: ((seq - 1) % 6) + 1,
    striker: 'A1',
    nonStriker: 'A2',
    bowler: 'B1',
    runsBat: 1,
    runsExtras: 0,
    totalRuns: 1,
    extraType: 'none',
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    scoreRuns: seq,
    scoreWickets: 0,
    scoreLegalBalls: seq,
    overs: `${Math.floor(seq / 6)}.${seq % 6}`,
    runRate: 6,
    commentary: null,
    commentarySource: 'pending',
    createdAt: new Date().toISOString(),
  };
}

function makeLiveBallEvent(seq: number): BallWsEvent {
  const ball = makeBall(seq);
  const scoreboard: ScoreboardSnapshot = {
    matchRound: 1,
    innings: 1,
    battingTeam: 'Team A',
    bowlingTeam: 'Team B',
    runs: seq,
    wickets: 0,
    legalBalls: seq,
    overs: ball.overs,
    runRate: 6,
    maxOvers: 10,
    target: null,
    requiredRuns: null,
    ballsRemaining: 60 - seq,
    currentOver: ball.overNumber,
    nextPredictableOver: ball.overNumber + 1,
    striker: 'A1',
    nonStriker: 'A2',
    bowler: 'B1',
    inningsComplete: false,
    matchComplete: false,
    resultText: null,
  };
  return {
    type: 'ball',
    ...ball,
    scoreboard,
    serverSentAt: Date.now(),
  };
}

function waitForCondition(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for condition`));
      }
    }, 10);
  });
}

describe('WsHub replay-then-live race condition safety', () => {
  let server: http.Server | null = null;
  let hub: WsHub | null = null;

  afterEach(async () => {
    if (hub) {
      await hub.close();
      hub = null;
    }
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('buffers mid-replay live balls, deduplicates overlap, and delivers strictly ordered [1,2,3,4,5]', async () => {
    const bus = new InMemoryEventBus();
    let releaseReplay!: (balls: BallRecord[]) => void;
    let replayQueryStarted!: () => void;

    const queryStartedPromise = new Promise<void>((resolve) => {
      replayQueryStarted = resolve;
    });

    server = http.createServer();
    hub = new WsHub(server, bus, {
      async getBallsSince(matchId, sinceSeq) {
        assert.equal(matchId, 'demo');
        if (sinceSeq === 0) {
          replayQueryStarted();
          return await new Promise<BallRecord[]>((resolve) => {
            releaseReplay = resolve;
          });
        }
        return [];
      },
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    const received: Array<{ seq: number; replayed?: boolean }> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as { type: string; seq: number; replayed?: boolean };
      if (msg.type === 'ball') {
        received.push({ seq: msg.seq, replayed: msg.replayed });
      }
    });

    await queryStartedPromise;

    // Emit live balls 3 (overlaps replay!) and 4 (missed by DB snapshot!) RIGHT DURING async replay.
    bus.publish('demo', makeLiveBallEvent(3));
    bus.publish('demo', makeLiveBallEvent(4));

    // Resolve DB replay with [1, 2, 3].
    releaseReplay([makeBall(1), makeBall(2), makeBall(3)]);

    await waitForCondition(() => received.length >= 4);

    // Now emit ball 5 in LIVE mode.
    bus.publish('demo', makeLiveBallEvent(5));
    await waitForCondition(() => received.length >= 5);

    assert.deepEqual(
      received.map((r) => r.seq),
      [1, 2, 3, 4, 5]
    );
    // Balls 1,2,3 came from replay; 4 came from buffer (live); 5 came straight from LIVE mode.
    assert.equal(received[0].replayed, true);
    assert.equal(received[1].replayed, true);
    assert.equal(received[2].replayed, true);
    assert.equal(received[3].replayed, undefined);
    assert.equal(received[4].replayed, undefined);

    ws.close();
  });

  it('rejects missing matchId, invalid since, and unknown match with explicit close codes', async () => {
    const bus = new InMemoryEventBus();
    server = http.createServer();
    hub = new WsHub(server, bus, {
      async getBallsSince(matchId) {
        if (matchId !== 'demo') {
          throw new AppError(404, `Match '${matchId}' not found`);
        }
        return [];
      },
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    const getCloseCode = (path: string) =>
      new Promise<number>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
        ws.on('close', (code) => resolve(code));
      });

    assert.equal(await getCloseCode('/ws'), 4400);
    assert.equal(await getCloseCode('/ws?matchId=demo&since=abc'), 4400);
    assert.equal(await getCloseCode('/ws?matchId=demo&since=-2'), 4400);
    assert.equal(await getCloseCode('/ws?matchId=missing&since=0'), 4404);
  });

  it('tracks active client count and cleans up on disconnect', async () => {
    const bus = new InMemoryEventBus();
    server = http.createServer();
    hub = new WsHub(server, bus, {
      async getBallsSince() {
        return [];
      },
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    assert.equal(hub.getActiveClientCount('demo'), 0);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    await new Promise<void>((resolve) => ws.on('open', () => resolve()));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(hub.getActiveClientCount('demo'), 1);

    await new Promise<void>((resolve) => {
      ws.on('close', () => resolve());
      ws.close();
    });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(hub.getActiveClientCount('demo'), 0);
  });
});
