export type ExtraType = 'none' | 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped';
export type PredictionBucket = '0-5' | '6-10' | '11+';
export type UserRole = 'fan' | 'admin';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export interface ScoreboardSnapshot {
  matchRound: number;
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  maxOvers: number;
  target: number | null;
  requiredRuns: number | null;
  ballsRemaining: number;
  currentOver: number;
  nextPredictableOver: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  inningsComplete: boolean;
  matchComplete: boolean;
  resultText: string | null;
}

export interface BallRecord {
  id?: string;
  matchId: string;
  seq: number;
  matchRound: number;
  innings: 1 | 2;
  overNumber: number;
  ballInOver: number;
  legalBallInOver: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  runsExtras: number;
  totalRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  scoreRuns: number;
  scoreWickets: number;
  scoreLegalBalls: number;
  overs: string;
  runRate: number;
  commentary: string | null;
  commentarySource: 'pending' | 'ai' | 'fallback';
  createdAt: string;
}

export interface MatchSummary {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: 'live' | 'completed';
  maxOvers: number;
  matchRound: number;
  currentInnings: 1 | 2;
  currentOver: number;
  lastSeq: number;
  teamARoster: string[];
  teamBRoster: string[];
  scoreboard: ScoreboardSnapshot;
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  matchRound: number;
  userId: string;
  innings: 1 | 2;
  overNumber: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
  scored: boolean;
  createdAt: string;
  scoredAt: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictionsScored: number;
  exactHits: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  moderationSource?: 'llm' | 'local_fallback';
  createdAt: string;
}

export type AskStatus = 'answered' | 'insufficient_data' | 'unsupported';
export type AskSource = 'llm' | 'deterministic_fallback' | 'refusal';

export interface AskResponse {
  answer: string;
  status: AskStatus;
  grounded: boolean;
  source: AskSource;
}

export interface SimulateOverridePayload {
  runsBat?: number;
  extraType?: ExtraType;
  extraRuns?: number;
  isWicket?: boolean;
  wicketType?: WicketType;
}

export type WsConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface BallWsEvent extends BallRecord {
  type: 'ball';
  scoreboard?: ScoreboardSnapshot;
  replayed?: boolean;
  serverSentAt?: number;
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
  message: ChatMessage;
}

export interface LeaderboardWsEvent {
  type: 'leaderboard';
  matchId: string;
  leaderboard: LeaderboardEntry[];
}

export interface PongWsEvent {
  type: 'pong';
  ts: number;
}

export type MatchWsEvent =
  | BallWsEvent
  | CommentaryWsEvent
  | ChatWsEvent
  | LeaderboardWsEvent
  | PongWsEvent;
