import http from 'http';
import { Duplex } from 'stream';
import { URL } from 'url';
import WebSocket, { WebSocketServer } from 'ws';
import { AppError } from '../middleware/errorHandler';
import { BallWsEvent, EventBus, MatchWsEvent } from './eventBus';
import { BallRecord, ScoreboardSnapshot } from './scoring';

const MAX_BUFFERED_BYTES = 1024 * 1024; // 1 MB backpressure guard
const HEARTBEAT_INTERVAL_MS = 30_000;
const REPLAY_CHUNK_SIZE = 500;
const MAX_REPLAY_BALLS = 5_000;

interface SocketState {
  ws: WebSocket;
  matchId: string;
  mode: 'REPLAYING' | 'LIVE';
  lastSentSeq: number;
  replayBuffer: BallWsEvent[];
  nonBallBuffer: MatchWsEvent[];
  isAlive: boolean;
}

export interface WsReplayProvider {
  getBallsSince(matchId: string, sinceSeq: number, limit?: number): Promise<BallRecord[]>;
  getScoreboardForMatch?(matchId: string): Promise<ScoreboardSnapshot | null>;
}

export interface WsHubOptions {
  path?: string;
  heartbeatIntervalMs?: number;
  maxReplayBalls?: number;
}

function parseSinceParam(raw: string | null): number | null {
  if (raw === null || raw === '') return 0;
  if (!/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return null;
  return parsed;
}

export class WsHub {
  private readonly wss: WebSocketServer;
  private readonly path: string;
  private readonly maxReplayBalls: number;
  private readonly matchClients = new Map<string, Set<SocketState>>();
  private readonly unsubscribers = new Map<string, () => void>();
  private readonly heartbeatTimer: NodeJS.Timeout;
  private readonly upgradeHandler: (req: http.IncomingMessage, socket: Duplex, head: Buffer) => void;

  constructor(
    private readonly server: http.Server,
    private readonly eventBus: EventBus,
    private readonly replayProvider: WsReplayProvider,
    options: WsHubOptions = {}
  ) {
    this.path = options.path ?? '/ws';
    this.maxReplayBalls = options.maxReplayBalls ?? MAX_REPLAY_BALLS;

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: 16 * 1024,
    });

    this.upgradeHandler = (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    };
    this.server.on('upgrade', this.upgradeHandler);

    const heartbeatMs = options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
    this.heartbeatTimer = setInterval(() => this.runHeartbeat(), heartbeatMs);
    this.heartbeatTimer.unref();
  }

  public getActiveClientCount(matchId?: string): number {
    if (matchId) {
      return this.matchClients.get(matchId)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.matchClients.values()) {
      total += set.size;
    }
    return total;
  }

  public async close(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    this.server.off('upgrade', this.upgradeHandler);

    for (const unsub of this.unsubscribers.values()) {
      unsub();
    }
    this.unsubscribers.clear();

    for (const set of this.matchClients.values()) {
      for (const state of set) {
        try {
          state.ws.close(1001, 'Server shutting down');
        } catch {
          state.ws.terminate();
        }
      }
      set.clear();
    }
    this.matchClients.clear();

    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }

  private handleUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    if (url.pathname !== this.path) {
      // Leave unhandled for any other upgrade handler, or close cleanly.
      socket.destroy();
      return;
    }

    const matchId = (url.searchParams.get('matchId') ?? '').trim();
    const since = parseSinceParam(url.searchParams.get('since'));

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      if (!matchId || since === null) {
        ws.close(4400, 'Invalid matchId or since query parameter');
        return;
      }
      void this.onConnection(ws, matchId, since);
    });
  }

  private async onConnection(ws: WebSocket, matchId: string, since: number): Promise<void> {
    // STEP 1: Register socket immediately in REPLAYING mode BEFORE querying DB.
    // Any live event emitted during replay is appended to replayBuffer so zero balls are missed.
    const state: SocketState = {
      ws,
      matchId,
      mode: 'REPLAYING',
      lastSentSeq: since,
      replayBuffer: [],
      nonBallBuffer: [],
      isAlive: true,
    };

    this.registerClient(state);

    ws.on('pong', () => {
      state.isAlive = true;
    });

    ws.on('message', (data) => {
      // Lightweight client-initiated ping support for browser clients.
      const text = data.toString();
      if (text === 'ping' && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      }
    });

    ws.on('close', () => {
      this.unregisterClient(state);
    });

    ws.on('error', () => {
      this.unregisterClient(state);
    });

    try {
      // STEP 2: Fetch missed balls from persistent storage in ascending seq chunks.
      let cursor = since;
      let replayedCount = 0;

      while (replayedCount < this.maxReplayBalls) {
        if (ws.readyState !== WebSocket.OPEN) {
          this.unregisterClient(state);
          return;
        }
        const batchSize = Math.min(REPLAY_CHUNK_SIZE, this.maxReplayBalls - replayedCount);
        const batch = await this.replayProvider.getBallsSince(matchId, cursor, batchSize);
        if (batch.length === 0) {
          break;
        }

        // STEP 3: Send replayed balls in strict ascending order, updating lastSentSeq.
        for (const ball of batch) {
          if (ws.readyState !== WebSocket.OPEN) {
            this.unregisterClient(state);
            return;
          }
          if (ball.seq <= state.lastSentSeq) {
            continue;
          }
          const payload: Record<string, unknown> = {
            type: 'ball',
            ...ball,
            replayed: true,
            serverSentAt: Date.now(),
          };
          this.sendRaw(state, JSON.stringify(payload));
          state.lastSentSeq = ball.seq;
          replayedCount += 1;
        }

        cursor = batch[batch.length - 1].seq;
        if (batch.length < batchSize) {
          break;
        }
      }

      if (ws.readyState !== WebSocket.OPEN) {
        this.unregisterClient(state);
        return;
      }

      // STEP 4 & 5: Synchronously drain buffered live balls (deduped & sorted) and flip to LIVE.
      // Because Node.js is single-threaded, no event listener can interleave during this block.
      state.replayBuffer.sort((a, b) => a.seq - b.seq);
      for (const bufferedBall of state.replayBuffer) {
        if (bufferedBall.seq <= state.lastSentSeq) {
          continue;
        }
        this.sendRaw(state, JSON.stringify(bufferedBall));
        state.lastSentSeq = bufferedBall.seq;
      }
      state.replayBuffer = [];

      for (const bufferedEvent of state.nonBallBuffer) {
        this.sendRaw(state, JSON.stringify(bufferedEvent));
      }
      state.nonBallBuffer = [];

      state.mode = 'LIVE';
    } catch (err) {
      this.unregisterClient(state);
      if (err instanceof AppError && err.statusCode === 404) {
        ws.close(4404, err.message);
        return;
      }
      console.error('[wsHub] Replay error for match', matchId, err);
      ws.close(1011, 'Failed to replay match deliveries');
    }
  }

  private registerClient(state: SocketState): void {
    let clients = this.matchClients.get(state.matchId);
    if (!clients) {
      clients = new Set();
      this.matchClients.set(state.matchId, clients);

      const unsubscribe = this.eventBus.subscribe(state.matchId, (event) => {
        this.broadcastToMatch(state.matchId, event);
      });
      this.unsubscribers.set(state.matchId, unsubscribe);
    }
    clients.add(state);
  }

  private unregisterClient(state: SocketState): void {
    const clients = this.matchClients.get(state.matchId);
    if (!clients) return;
    clients.delete(state);

    if (clients.size === 0) {
      this.matchClients.delete(state.matchId);
      const unsub = this.unsubscribers.get(state.matchId);
      if (unsub) {
        unsub();
        this.unsubscribers.delete(state.matchId);
      }
    }
  }

  private broadcastToMatch(matchId: string, event: MatchWsEvent): void {
    const clients = this.matchClients.get(matchId);
    if (!clients || clients.size === 0) return;

    // Pre-serialize ONCE for all LIVE clients (fast fan-out well below 1s SLA).
    const serialized = JSON.stringify(event);

    for (const state of clients) {
      if (state.ws.readyState !== WebSocket.OPEN) {
        this.unregisterClient(state);
        continue;
      }

      if (state.mode === 'REPLAYING') {
        if (event.type === 'ball') {
          state.replayBuffer.push(event);
        } else {
          state.nonBallBuffer.push(event);
        }
        continue;
      }

      if (event.type === 'ball') {
        if (event.seq <= state.lastSentSeq) {
          continue;
        }
        this.sendRaw(state, serialized);
        state.lastSentSeq = event.seq;
      } else {
        this.sendRaw(state, serialized);
      }
    }
  }

  private sendRaw(state: SocketState, serialized: string): void {
    if (state.ws.readyState !== WebSocket.OPEN) return;
    if (state.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      this.unregisterClient(state);
      state.ws.terminate();
      return;
    }
    state.ws.send(serialized, (err) => {
      if (err) {
        this.unregisterClient(state);
      }
    });
  }

  private runHeartbeat(): void {
    for (const clients of this.matchClients.values()) {
      for (const state of clients) {
        if (!state.isAlive) {
          this.unregisterClient(state);
          state.ws.terminate();
          continue;
        }
        state.isAlive = false;
        if (state.ws.readyState === WebSocket.OPEN) {
          state.ws.ping();
        }
      }
    }
  }
}
