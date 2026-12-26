import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import WebSocket from 'ws';
import { BallWsEvent, InMemoryEventBus } from '../../src/core/eventBus';
import { BallRecord, ScoreboardSnapshot } from '../../src/core/scoring';
import { WsHub } from '../../src/core/wsHub';

function makeBallEvent(seq: number): BallWsEvent {
  const ball: BallRecord = {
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
    runsBat: 2,
    runsExtras: 0,
    totalRuns: 2,
    extraType: 'none',
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    scoreRuns: seq * 2,
    scoreWickets: 0,
    scoreLegalBalls: seq,
    overs: `${Math.floor(seq / 6)}.${seq % 6}`,
    runRate: 12,
    commentary: null,
    commentarySource: 'pending',
    createdAt: new Date().toISOString(),
  };
  const scoreboard: ScoreboardSnapshot = {
    matchRound: 1,
    innings: 1,
    battingTeam: 'Coastal Strikers',
    bowlingTeam: 'Deccan Mavericks',
    runs: seq * 2,
    wickets: 0,
    legalBalls: seq,
    overs: ball.overs,
    runRate: 12,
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

describe('Phase 3 Realtime 50-Client WebSocket verification', () => {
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

  it('delivers live balls to 50 simultaneous clients under 1s and replays missed balls exactly on reconnect', async () => {
    const bus = new InMemoryEventBus();
    const store: BallRecord[] = [];

    server = http.createServer();
    hub = new WsHub(server, bus, {
      async getBallsSince(_matchId, sinceSeq, limit = 500) {
        return store.filter((b) => b.seq > sinceSeq).slice(0, limit);
      },
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    const CLIENT_COUNT = 50;
    const RECONNECT_SUBSET = 10;

    interface ClientState {
      ws: WebSocket;
      seqs: number[];
      latenciesMs: number[];
    }

    const connectClient = async (since: number): Promise<ClientState> => {
      const state: ClientState = {
        ws: new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${since}`),
        seqs: [],
        latenciesMs: [],
      };
      state.ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as {
          type: string;
          seq: number;
          replayed?: boolean;
          serverSentAt?: number;
        };
        if (msg.type === 'ball') {
          state.seqs.push(msg.seq);
          if (!msg.replayed && typeof msg.serverSentAt === 'number') {
            state.latenciesMs.push(Date.now() - msg.serverSentAt);
          }
        }
      });
      await new Promise<void>((resolve, reject) => {
        state.ws.once('open', () => resolve());
        state.ws.once('error', reject);
      });
      return state;
    };

    const clients = await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () => connectClient(0))
    );
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(hub.getActiveClientCount('demo'), CLIENT_COUNT);

    const emitBall = (seq: number) => {
      const event = makeBallEvent(seq);
      store.push(event);
      bus.publish('demo', event);
    };

    // Emit live balls 1..3 to all 50 clients.
    for (let s = 1; s <= 3; s++) {
      emitBall(s);
    }
    await new Promise((r) => setTimeout(r, 150));

    for (const c of clients) {
      assert.deepEqual(c.seqs, [1, 2, 3]);
    }

    // Disconnect 10 clients after seq=3.
    for (let i = 0; i < RECONNECT_SUBSET; i++) {
      await new Promise<void>((resolve) => {
        clients[i].ws.once('close', () => resolve());
        clients[i].ws.close();
      });
    }
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(hub.getActiveClientCount('demo'), CLIENT_COUNT - RECONNECT_SUBSET);

    // Emit missed balls 4..7 while those 10 are offline.
    for (let s = 4; s <= 7; s++) {
      emitBall(s);
    }
    await new Promise((r) => setTimeout(r, 100));

    // Reconnect the 10 clients with since=3.
    const reconnected = await Promise.all(
      Array.from({ length: RECONNECT_SUBSET }, () => connectClient(3))
    );

    // Emit live balls 8..10 so we verify exact replay -> live transition.
    await new Promise((r) => setTimeout(r, 50));
    for (let s = 8; s <= 10; s++) {
      emitBall(s);
    }
    await new Promise((r) => setTimeout(r, 200));

    // Connected 40 clients must have [1..10].
    for (let i = RECONNECT_SUBSET; i < CLIENT_COUNT; i++) {
      assert.deepEqual(clients[i].seqs, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      for (const lat of clients[i].latenciesMs) {
        assert.ok(lat < 1000, `Latency ${lat}ms exceeded 1000ms SLA`);
      }
    }

    // Reconnected 10 clients must have exact [4,5,6,7,8,9,10] (no gaps, no duplicates, strict order).
    for (const rc of reconnected) {
      assert.deepEqual(rc.seqs, [4, 5, 6, 7, 8, 9, 10]);
      for (const lat of rc.latenciesMs) {
        assert.ok(lat < 1000, `Latency ${lat}ms exceeded 1000ms SLA`);
      }
    }

    // Cleanup
    for (let i = RECONNECT_SUBSET; i < CLIENT_COUNT; i++) clients[i].ws.close();
    for (const rc of reconnected) rc.ws.close();
  });
});
