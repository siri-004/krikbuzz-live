import {
  AskResponse,
  AuthResponse,
  BallRecord,
  ChatMessage,
  LeaderboardEntry,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  ScoreboardSnapshot,
  SimulateOverridePayload,
} from '../types';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly retryAfterSec?: number;

  constructor(status: number, message: string, code?: string, retryAfterSec?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  token?: string | null;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Network unavailable. Please check your connection and retry.');
  }

  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const retryHeader = response.headers.get('retry-after');
    const retryAfterSec =
      retryHeader && /^\d+$/.test(retryHeader) ? Number(retryHeader) : undefined;
    const message =
      (payload && typeof payload.error === 'string' && payload.error) ||
      `Request failed (${response.status})`;
    const code = payload && typeof payload.code === 'string' ? payload.code : undefined;
    throw new ApiError(response.status, message, code, retryAfterSec);
  }

  return payload as T;
}

export const api = {
  signup(input: { email: string; password: string; name: string }) {
    return request<AuthResponse>('/api/auth/signup', { method: 'POST', body: input });
  },

  login(input: { email: string; password: string }) {
    return request<AuthResponse>('/api/auth/login', { method: 'POST', body: input });
  },

  getMatches() {
    return request<{ matches: MatchSummary[] }>('/api/matches');
  },

  getBallsSince(matchId: string, sinceSeq: number) {
    return request<{ balls: BallRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${encodeURIComponent(String(sinceSeq))}`
    );
  },

  getLeaderboard(matchId: string) {
    return request<{ matchId: string; leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    );
  },

  getMyPredictions(matchId: string, token: string) {
    return request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      { token }
    );
  },

  submitPrediction(
    matchId: string,
    input: { innings: 1 | 2; over: number; bucket: PredictionBucket },
    token: string
  ) {
    return request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body: input, token }
    );
  },

  getChatHistory(matchId: string, limit = 50) {
    return request<{ messages: ChatMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`
    );
  },

  postChat(matchId: string, text: string, token: string) {
    return request<{ message: ChatMessage }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: { text }, token }
    );
  },

  askMatch(matchId: string, question: string) {
    return request<AskResponse>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: { question },
    });
  },

  simulateBall(matchId: string, token: string, override?: SimulateOverridePayload) {
    return request<{ ball: BallRecord; scoreboard: ScoreboardSnapshot }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST', body: override ?? {}, token }
    );
  },
};
