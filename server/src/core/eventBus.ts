import { CommittedBallEvent } from './ballService';
import { BallRecord, ScoreboardSnapshot } from './scoring';

export interface BallWsEvent extends BallRecord {
  type: 'ball';
  seq: number;
  scoreboard: ScoreboardSnapshot;
  serverSentAt: number;
}

export interface CommentaryWsEvent {
  type: 'commentary';
  matchId: string;
  seq: number;
  commentary: string;
  source: 'ai' | 'fallback';
}

export interface ChatWsEvent {
  type: 'chat';
  matchId: string;
  message: {
    id: string;
    matchId: string;
    userId: string;
    userName: string;
    text: string;
    createdAt: string;
  };
}

export interface LeaderboardWsEvent {
  type: 'leaderboard';
  matchId: string;
  leaderboard: Array<{
    rank: number;
    userId: string;
    name: string;
    points: number;
    predictionsScored: number;
    exactHits: number;
  }>;
}

export type MatchWsEvent =
  | BallWsEvent
  | CommentaryWsEvent
  | ChatWsEvent
  | LeaderboardWsEvent;

export type EventBusListener = (event: MatchWsEvent) => void;

export interface EventBus {
  publish(matchId: string, event: MatchWsEvent): void;
  subscribe(matchId: string, listener: EventBusListener): () => void;
  close(): Promise<void>;
}

export function toBallWsEvent(committed: CommittedBallEvent): BallWsEvent {
  return {
    type: 'ball',
    ...committed.ball,
    scoreboard: committed.scoreboard,
    serverSentAt: Date.now(),
  };
}

/**
 * Single-instance in-memory EventBus.
 * Designed behind the EventBus interface so a Redis Pub/Sub adapter (G1)
 * can be dropped in without changing WsHub or BallService.
 */
export class InMemoryEventBus implements EventBus {
  private readonly channels = new Map<string, Set<EventBusListener>>();

  public publish(matchId: string, event: MatchWsEvent): void {
    const listeners = this.channels.get(matchId);
    if (!listeners || listeners.size === 0) return;
    for (const listener of listeners) {
      try {
        listener(event);
      } catch (err) {
        console.error('[eventBus] Listener error:', err);
      }
    }
  }

  public subscribe(matchId: string, listener: EventBusListener): () => void {
    let listeners = this.channels.get(matchId);
    if (!listeners) {
      listeners = new Set();
      this.channels.set(matchId, listeners);
    }
    listeners.add(listener);

    return () => {
      const current = this.channels.get(matchId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.channels.delete(matchId);
      }
    };
  }

  public async close(): Promise<void> {
    this.channels.clear();
  }
}
