import { Pool, PoolClient } from 'pg';
import { AppError } from '../middleware/errorHandler';
import { OverEndedContext } from './ballService';

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export interface PredictionRecord {
  id: string;
  matchId: string;
  matchRound: number;
  userId: string;
  innings: 1 | 2;
  over: number;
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

export interface SubmitPredictionInput {
  matchId: string;
  userId: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
}

export interface PredictionRepository {
  submitPrediction(input: SubmitPredictionInput): Promise<PredictionRecord>;
  getLeaderboard(matchId: string): Promise<LeaderboardEntry[]>;
  getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]>;
  scoreOverPredictions(client: PoolClient, ctx: OverEndedContext): Promise<number>;
}

export function classifyRunsBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(
  predicted: PredictionBucket,
  actualRuns: number
): { actualBucket: PredictionBucket; points: 0 | 3 | 10 } {
  const actualBucket = classifyRunsBucket(actualRuns);
  const predictedIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  const diff = Math.abs(predictedIdx - actualIdx);

  if (diff === 0) return { actualBucket, points: 10 };
  if (diff === 1) return { actualBucket, points: 3 };
  return { actualBucket, points: 0 };
}

export function isOverLockedByState(params: {
  targetInnings: 1 | 2;
  targetOver: number;
  currentInnings: 1 | 2;
  currentOver: number;
  hasAnyBallInTargetOver: boolean;
}): boolean {
  if (params.targetInnings < params.currentInnings) return true;
  if (params.targetInnings === params.currentInnings && params.targetOver < params.currentOver) {
    return true;
  }
  return params.hasAnyBallInTargetOver;
}

interface PredictionRow {
  id: string;
  match_id: string;
  match_round: number;
  user_id: string;
  innings: 1 | 2;
  over_number: number;
  bucket: PredictionBucket;
  actual_runs: number | null;
  actual_bucket: PredictionBucket | null;
  points: number | null;
  scored: boolean;
  created_at: Date;
  scored_at: Date | null;
}

function mapPredictionRow(row: PredictionRow): PredictionRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    matchRound: row.match_round,
    userId: row.user_id,
    innings: row.innings,
    over: row.over_number,
    bucket: row.bucket,
    actualRuns: row.actual_runs,
    actualBucket: row.actual_bucket,
    points: row.points,
    scored: row.scored,
    createdAt: new Date(row.created_at).toISOString(),
    scoredAt: row.scored_at ? new Date(row.scored_at).toISOString() : null,
  };
}

export class PredictionService implements PredictionRepository {
  constructor(private readonly pool: Pool) {}

  async submitPrediction(input: SubmitPredictionInput): Promise<PredictionRecord> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // Lock match row so prediction lock check is race-free against the ball simulator.
      const matchRes = await client.query<{
        id: string;
        max_overs: number;
        match_round: number;
        current_innings: 1 | 2;
        current_over: number;
      }>(
        `SELECT id, max_overs, match_round, current_innings, current_over
         FROM matches
         WHERE id = $1
         FOR UPDATE`,
        [input.matchId]
      );

      if (!matchRes.rowCount) {
        throw new AppError(404, `Match '${input.matchId}' not found`);
      }

      const match = matchRes.rows[0];
      if (input.over < 1 || input.over > match.max_overs) {
        throw new AppError(400, `Over must be between 1 and ${match.max_overs}`);
      }

      const ballCheck = await client.query(
        `SELECT 1 FROM balls
         WHERE match_id = $1 AND match_round = $2 AND innings = $3 AND over_number = $4
         LIMIT 1`,
        [match.id, match.match_round, input.innings, input.over]
      );

      const locked = isOverLockedByState({
        targetInnings: input.innings,
        targetOver: input.over,
        currentInnings: match.current_innings,
        currentOver: match.current_over,
        hasAnyBallInTargetOver: Boolean(ballCheck.rowCount && ballCheck.rowCount > 0),
      });

      if (locked) {
        throw new AppError(
          409,
          `Predictions are locked for innings ${input.innings}, over ${input.over}`
        );
      }

      const insertRes = await client.query<PredictionRow>(
        `INSERT INTO predictions (match_id, match_round, user_id, innings, over_number, bucket)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [match.id, match.match_round, input.userId, input.innings, input.over, input.bucket]
      );

      await client.query('COMMIT');
      return mapPredictionRow(insertRes.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      const pgErr = err as { code?: string };
      if (pgErr?.code === '23505') {
        throw new AppError(
          409,
          `You have already submitted a prediction for innings ${input.innings}, over ${input.over}`
        );
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async scoreOverPredictions(client: PoolClient, ctx: OverEndedContext): Promise<number> {
    const pendingRes = await client.query<{ id: string; bucket: PredictionBucket }>(
      `SELECT id, bucket FROM predictions
       WHERE match_id = $1 AND match_round = $2 AND innings = $3 AND over_number = $4 AND scored = false
       FOR UPDATE`,
      [ctx.matchId, ctx.matchRound, ctx.innings, ctx.overNumber]
    );

    if (!pendingRes.rowCount) {
      return 0;
    }

    for (const row of pendingRes.rows) {
      const { actualBucket, points } = scorePrediction(row.bucket, ctx.actualRuns);
      await client.query(
        `UPDATE predictions
         SET actual_runs = $2,
             actual_bucket = $3,
             points = $4,
             scored = true,
             scored_at = now()
         WHERE id = $1`,
        [row.id, ctx.actualRuns, actualBucket, points]
      );
    }

    return pendingRes.rowCount;
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const matchExists = await this.pool.query('SELECT 1 FROM matches WHERE id = $1', [matchId]);
    if (!matchExists.rowCount) {
      throw new AppError(404, `Match '${matchId}' not found`);
    }

    const res = await this.pool.query<{
      user_id: string;
      name: string;
      points: number;
      predictions_scored: number;
      exact_hits: number;
    }>(
      `SELECT u.id AS user_id,
              u.name,
              COALESCE(SUM(p.points), 0)::int AS points,
              COUNT(p.id) FILTER (WHERE p.scored)::int AS predictions_scored,
              COUNT(p.id) FILTER (WHERE p.points = 10)::int AS exact_hits
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1
       GROUP BY u.id, u.name
       ORDER BY points DESC, exact_hits DESC, u.name ASC`,
      [matchId]
    );

    return res.rows.map((row, idx) => ({
      rank: idx + 1,
      userId: row.user_id,
      name: row.name,
      points: Number(row.points),
      predictionsScored: Number(row.predictions_scored),
      exactHits: Number(row.exact_hits),
    }));
  }

  async getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]> {
    const res = await this.pool.query<PredictionRow>(
      `SELECT p.*
       FROM predictions p
       JOIN matches m ON m.id = p.match_id
       WHERE p.match_id = $1 AND p.user_id = $2
       ORDER BY (p.match_round = m.match_round) DESC, p.created_at DESC
       LIMIT 30`,
      [matchId, userId]
    );
    return res.rows.map(mapPredictionRow);
  }
}
