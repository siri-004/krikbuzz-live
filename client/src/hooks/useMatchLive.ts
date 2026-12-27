import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { MatchWsClient, writeStoredSeq } from '../lib/wsClient';
import {
  BallRecord,
  BallWsEvent,
  ChatMessage,
  LeaderboardEntry,
  MatchSummary,
  MatchWsEvent,
  PredictionRecord,
  ScoreboardSnapshot,
  WsConnectionStatus,
} from '../types';

const MAX_FEED_BALLS = 120;

function deriveScoreboardFromBall(prev: ScoreboardSnapshot, ball: BallRecord): ScoreboardSnapshot {
  const maxLegalBalls = prev.maxOvers * 6;
  const isSameInnings = ball.innings === prev.innings && ball.matchRound === prev.matchRound;
  const target = isSameInnings ? prev.target : null;
  const inningsComplete =
    ball.scoreWickets >= 10 ||
    ball.scoreLegalBalls >= maxLegalBalls ||
    (ball.innings === 2 && target !== null && ball.scoreRuns >= target);
  const overCompleted = ball.isLegal && ball.legalBallInOver === 6;
  const currentOver = overCompleted ? ball.overNumber + 1 : ball.overNumber;

  return {
    ...prev,
    matchRound: ball.matchRound,
    innings: ball.innings,
    runs: ball.scoreRuns,
    wickets: ball.scoreWickets,
    legalBalls: ball.scoreLegalBalls,
    overs: ball.overs,
    runRate: ball.runRate,
    requiredRuns:
      ball.innings === 2 && target !== null ? Math.max(0, target - ball.scoreRuns) : null,
    ballsRemaining: Math.max(0, maxLegalBalls - ball.scoreLegalBalls),
    currentOver,
    nextPredictableOver: inningsComplete ? 1 : Math.min(prev.maxOvers, ball.overNumber + 1),
    striker: ball.striker,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
    inningsComplete,
    matchComplete: ball.innings === 2 && inningsComplete,
  };
}

function mergeBallsBySeq(existing: BallRecord[], incoming: BallRecord[]): BallRecord[] {
  const map = new Map<number, BallRecord>();
  for (const b of existing) map.set(b.seq, b);
  for (const b of incoming) map.set(b.seq, b);
  return Array.from(map.values())
    .sort((a, b) => b.seq - a.seq)
    .slice(0, MAX_FEED_BALLS);
}

export function useMatchLive(matchId: string, token: string | null, onUnauthorized?: () => void) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [match, setMatch] = useState<MatchSummary | null>(null);
  const [scoreboard, setScoreboard] = useState<ScoreboardSnapshot | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [totalBallsTrimmed, setTotalBallsTrimmed] = useState(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardUpdatedAt, setLeaderboardUpdatedAt] = useState(0);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting');
  const [lastSeq, setLastSeq] = useState(0);

  const tokenRef = useRef<string | null>(token);
  tokenRef.current = token;
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;
  const wsClientRef = useRef<MatchWsClient | null>(null);
  const lastPredFetchMsRef = useRef(0);
  const lastPeriodRef = useRef<{ round: number; innings: number } | null>(null);

  const refreshMyPredictions = useCallback(
    async (force = false) => {
      const activeToken = tokenRef.current;
      if (!activeToken) {
        setMyPredictions([]);
        return;
      }
      const now = Date.now();
      if (!force && now - lastPredFetchMsRef.current < 1000) {
        return;
      }
      lastPredFetchMsRef.current = now;
      try {
        const res = await api.getMyPredictions(matchId, activeToken);
        setMyPredictions(res.predictions);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorizedRef.current?.();
        }
      }
    },
    [matchId]
  );

  const refreshMatchMeta = useCallback(async () => {
    const res = await api.getMatches();
    const target = res.matches.find((m) => m.id === matchId) ?? res.matches[0] ?? null;
    if (target) {
      setMatch(target);
      setScoreboard(target.scoreboard);
      lastPeriodRef.current = {
        round: target.scoreboard.matchRound,
        innings: target.scoreboard.innings,
      };
    }
    return target;
  }, [matchId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    const handleWsEvent = (event: MatchWsEvent) => {
      if (cancelled) return;

      if (event.type === 'ball') {
        const ballEvent = event as BallWsEvent;
        setBalls((prev) => {
          const merged = mergeBallsBySeq(prev, [ballEvent]);
          if (merged.length >= MAX_FEED_BALLS) {
            setTotalBallsTrimmed(true);
          }
          return merged;
        });

        const prevPeriod = lastPeriodRef.current;
        const periodChanged =
          prevPeriod !== null &&
          (prevPeriod.round !== ballEvent.matchRound || prevPeriod.innings !== ballEvent.innings);
        lastPeriodRef.current = { round: ballEvent.matchRound, innings: ballEvent.innings };

        setScoreboard((prev) => {
          if (ballEvent.scoreboard) {
            return ballEvent.scoreboard;
          }
          return prev ? deriveScoreboardFromBall(prev, ballEvent) : prev;
        });

        // Replayed balls omit scoreboard snapshots; refresh full match metadata if an innings/round boundary passed.
        if (!ballEvent.scoreboard && periodChanged) {
          void refreshMatchMeta();
        }

        // If a ball completed an over or rolled into a new match round, refresh match/predictions.
        if (ballEvent.isLegal && ballEvent.legalBallInOver === 6) {
          void refreshMyPredictions();
        }
        return;
      }

      if (event.type === 'commentary') {
        setBalls((prev) =>
          prev.map((b) =>
            b.seq === event.seq
              ? { ...b, commentary: event.commentary, commentarySource: event.source }
              : b
          )
        );
        return;
      }

      if (event.type === 'chat') {
        setChatMessages((prev) => {
          if (prev.some((m) => m.id === event.message.id)) {
            return prev;
          }
          return [...prev, event.message].slice(-100);
        });
        return;
      }

      if (event.type === 'leaderboard') {
        setLeaderboard(event.leaderboard);
        setLeaderboardUpdatedAt(Date.now());
        void refreshMyPredictions();
      }
    };

    const hydrate = async () => {
      try {
        const matchesRes = await api.getMatches();
        if (cancelled) return;

        const targetMatch =
          matchesRes.matches.find((m) => m.id === matchId) ?? matchesRes.matches[0] ?? null;
        if (!targetMatch) {
          setLoadError(`Match '${matchId}' was not found on the server.`);
          setLoading(false);
          return;
        }

        // Fetch only the latest window so long-running demo matches never pull stale rows
        // (server caps /balls at 1000 ASC, which would otherwise trigger massive WS replay).
        const initialSince = Math.max(0, targetMatch.lastSeq - MAX_FEED_BALLS);
        const [ballsRes, leaderboardRes, chatRes] = await Promise.all([
          api.getBallsSince(targetMatch.id, initialSince),
          api.getLeaderboard(targetMatch.id),
          api.getChatHistory(targetMatch.id, 50),
        ]);

        if (cancelled) return;

        const fetchedBalls = ballsRes.balls;
        const newestSeq =
          fetchedBalls.length > 0
            ? fetchedBalls[fetchedBalls.length - 1].seq
            : targetMatch.lastSeq;

        setMatch(targetMatch);
        setScoreboard(targetMatch.scoreboard);
        lastPeriodRef.current = {
          round: targetMatch.scoreboard.matchRound,
          innings: targetMatch.scoreboard.innings,
        };
        setBalls(mergeBallsBySeq([], fetchedBalls));
        setTotalBallsTrimmed(targetMatch.lastSeq > MAX_FEED_BALLS);
        setLeaderboard(leaderboardRes.leaderboard);
        setChatMessages(chatRes.messages);
        setLastSeq(newestSeq);
        writeStoredSeq(matchId, newestSeq);
        setLoading(false);

        const client = new MatchWsClient({
          matchId: targetMatch.id,
          initialSince: newestSeq,
          onEvent: handleWsEvent,
          onStatusChange: (status) => {
            if (!cancelled) setWsStatus(status);
          },
          onSeqUpdate: (seq) => {
            if (!cancelled) setLastSeq(seq);
          },
        });
        wsClientRef.current = client;
        client.start();
      } catch (err) {
        if (cancelled) return;
        setLoadError(
          err instanceof Error ? err.message : 'Unable to connect to Krikbuzz Live backend.'
        );
        setLoading(false);
      }
    };

    void hydrate();

    return () => {
      cancelled = true;
      wsClientRef.current?.stop();
      wsClientRef.current = null;
    };
  }, [matchId, refreshMyPredictions]);

  useEffect(() => {
    void refreshMyPredictions(true);
  }, [token, refreshMyPredictions]);

  const appendLocalChatMessage = useCallback((msg: ChatMessage) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === msg.id)) return prev;
      return [...prev, msg].slice(-100);
    });
  }, []);

  const appendLocalPrediction = useCallback((pred: PredictionRecord) => {
    setMyPredictions((prev) => {
      const exists = prev.some((p) => p.id === pred.id);
      if (exists) return prev;
      return [pred, ...prev];
    });
  }, []);

  const retryLoad = useCallback(() => {
    window.location.reload();
  }, []);

  return {
    loading,
    loadError,
    match,
    scoreboard,
    balls,
    totalBallsTrimmed,
    leaderboard,
    leaderboardUpdatedAt,
    chatMessages,
    myPredictions,
    wsStatus,
    lastSeq,
    refreshMatchMeta,
    refreshMyPredictions,
    appendLocalChatMessage,
    appendLocalPrediction,
    retryLoad,
  };
}
