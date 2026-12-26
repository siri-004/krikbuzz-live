import { Pool, PoolClient } from 'pg';
import { AppError } from '../middleware/errorHandler';
import {
  applyDelivery,
  BallRecord,
  buildScoreboard,
  calculateRunRate,
  DeliveryOutcome,
  deriveNextDeliveryState,
  ExtraType,
  formatOvers,
  MatchMeta,
  rollWeightedOutcome,
  ScoreboardSnapshot,
} from './scoring';

export interface MatchSummary extends MatchMeta {
  scoreboard: ScoreboardSnapshot;
}

export interface CommittedBallEvent {
  ball: BallRecord;
  scoreboard: ScoreboardSnapshot;
  overCompleted: boolean;
  inningsCompleted: boolean;
  matchCompleted: boolean;
}

export interface OverEndedContext {
  matchId: string;
  matchRound: number;
  innings: 1 | 2;
  overNumber: number;
  actualRuns: number;
}

export interface BallServiceOptions {
  retentionLimit?: number;
  onOverEnded?: (client: PoolClient, ctx: OverEndedContext) => Promise<void>;
  onBallCommitted?: (event: CommittedBallEvent) => void;
  random?: () => number;
}

export interface MatchRepository {
  listMatches(): Promise<MatchSummary[]>;
  getBallsSince(matchId: string, sinceSeq: number, limit?: number): Promise<BallRecord[]>;
  simulateNextBall(matchId: string, overrideOutcome?: DeliveryOutcome): Promise<CommittedBallEvent>;
  pruneOldBalls(matchId: string, retentionLimit: number): Promise<number>;
}

interface MatchRow {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  status: 'live' | 'completed';
  max_overs: number;
  match_round: number;
  current_innings: 1 | 2;
  current_over: number;
  last_seq: string | number;
  team_a_roster: string[];
  team_b_roster: string[];
}

interface BallRow {
  id: string;
  match_id: string;
  seq: string | number;
  match_round: number;
  innings: 1 | 2;
  over_number: number;
  ball_in_over: number;
  legal_ball_in_over: number;
  striker: string;
  non_striker: string;
  bowler: string;
  runs_bat: number;
  runs_extras: number;
  total_runs: number;
  extra_type: ExtraType;
  is_legal: boolean;
  is_wicket: boolean;
  wicket_type: string | null;
  dismissed_batter: string | null;
  score_runs: number;
  score_wickets: number;
  score_legal_balls: number;
  commentary: string | null;
  commentary_source: 'pending' | 'ai' | 'fallback';
  created_at: Date;
}

function mapMatchRow(row: MatchRow): MatchMeta {
  return {
    id: row.id,
    title: row.title,
    teamA: row.team_a,
    teamB: row.team_b,
    status: row.status,
    maxOvers: row.max_overs,
    matchRound: row.match_round,
    currentInnings: row.current_innings,
    currentOver: row.current_over,
    lastSeq: Number(row.last_seq),
    teamARoster: Array.isArray(row.team_a_roster) ? row.team_a_roster : [],
    teamBRoster: Array.isArray(row.team_b_roster) ? row.team_b_roster : [],
  };
}

function mapBallRow(row: BallRow): BallRecord {
  const scoreLegalBalls = Number(row.score_legal_balls);
  const scoreRuns = Number(row.score_runs);
  return {
    id: row.id,
    matchId: row.match_id,
    seq: Number(row.seq),
    matchRound: row.match_round,
    innings: row.innings,
    overNumber: row.over_number,
    ballInOver: row.ball_in_over,
    legalBallInOver: row.legal_ball_in_over,
    striker: row.striker,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    runsBat: row.runs_bat,
    runsExtras: row.runs_extras,
    totalRuns: row.total_runs,
    extraType: row.extra_type,
    isLegal: row.is_legal,
    isWicket: row.is_wicket,
    wicketType: row.wicket_type,
    dismissedBatter: row.dismissed_batter,
    scoreRuns,
    scoreWickets: row.score_wickets,
    scoreLegalBalls,
    overs: formatOvers(scoreLegalBalls),
    runRate: calculateRunRate(scoreRuns, scoreLegalBalls),
    commentary: row.commentary,
    commentarySource: row.commentary_source,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

async function getLatestBallInRound(
  client: PoolClient | Pool,
  matchId: string,
  matchRound: number
): Promise<BallRecord | null> {
  const res = await client.query<BallRow>(
    `SELECT * FROM balls
     WHERE match_id = $1 AND match_round = $2
     ORDER BY seq DESC
     LIMIT 1`,
    [matchId, matchRound]
  );
  return res.rows[0] ? mapBallRow(res.rows[0]) : null;
}

async function getInnings1Total(
  client: PoolClient | Pool,
  matchId: string,
  matchRound: number
): Promise<number | null> {
  const res = await client.query<{ total: string | null }>(
    `SELECT MAX(score_runs)::text AS total
     FROM balls
     WHERE match_id = $1 AND match_round = $2 AND innings = 1`,
    [matchId, matchRound]
  );
  const val = res.rows[0]?.total;
  return val !== null && val !== undefined ? Number(val) : null;
}

async function getDismissedBatters(
  client: PoolClient | Pool,
  matchId: string,
  matchRound: number,
  innings: 1 | 2
): Promise<string[]> {
  const res = await client.query<{ dismissed_batter: string }>(
    `SELECT dismissed_batter FROM balls
     WHERE match_id = $1 AND match_round = $2 AND innings = $3
       AND is_wicket = true AND dismissed_batter IS NOT NULL`,
    [matchId, matchRound, innings]
  );
  return res.rows.map((r) => r.dismissed_batter);
}

export class BallService implements MatchRepository {
  private readonly retentionLimit: number;
  private readonly random: () => number;
  private onOverEnded?: (client: PoolClient, ctx: OverEndedContext) => Promise<void>;
  private onBallCommitted?: (event: CommittedBallEvent) => void;

  constructor(private readonly pool: Pool, options: BallServiceOptions = {}) {
    this.retentionLimit = options.retentionLimit ?? 5000;
    this.onOverEnded = options.onOverEnded;
    this.onBallCommitted = options.onBallCommitted;
    this.random = options.random ?? Math.random;
  }

  public setHooks(hooks: Pick<BallServiceOptions, 'onOverEnded' | 'onBallCommitted'>): void {
    if (hooks.onOverEnded) this.onOverEnded = hooks.onOverEnded;
    if (hooks.onBallCommitted) this.onBallCommitted = hooks.onBallCommitted;
  }

  async listMatches(): Promise<MatchSummary[]> {
    const res = await this.pool.query<MatchRow>(
      `SELECT * FROM matches ORDER BY id ASC`
    );

    const summaries: MatchSummary[] = [];
    for (const row of res.rows) {
      const match = mapMatchRow(row);
      const lastBall = await getLatestBallInRound(this.pool, match.id, match.matchRound);
      const innings1Runs = lastBall
        ? await getInnings1Total(this.pool, match.id, match.matchRound)
        : null;

      const maxLegalBalls = match.maxOvers * 6;
      const target =
        lastBall && lastBall.innings === 2 && innings1Runs !== null ? innings1Runs + 1 : null;
      const chaseWon =
        Boolean(lastBall && lastBall.innings === 2 && target !== null && lastBall.scoreRuns >= target);
      const inningsComplete = Boolean(
        lastBall &&
          (lastBall.scoreWickets >= 10 || lastBall.scoreLegalBalls >= maxLegalBalls || chaseWon)
      );
      const matchComplete = Boolean(lastBall && lastBall.innings === 2 && inningsComplete);
      const currentOverHasBall = Boolean(
        lastBall && !inningsComplete && !(lastBall.isLegal && lastBall.legalBallInOver === 6)
      );

      const scoreboard = lastBall
        ? buildScoreboard({
            match,
            matchRound: match.matchRound,
            innings: lastBall.innings,
            runs: lastBall.scoreRuns,
            wickets: lastBall.scoreWickets,
            legalBalls: lastBall.scoreLegalBalls,
            target,
            striker: lastBall.striker,
            nonStriker: lastBall.nonStriker,
            bowler: lastBall.bowler,
            currentOverHasBall,
            currentOver: match.currentOver,
            inningsComplete,
            matchComplete,
          })
        : buildScoreboard({
            match,
            matchRound: match.matchRound,
            innings: match.currentInnings,
            runs: 0,
            wickets: 0,
            legalBalls: 0,
            target: null,
            striker: match.teamARoster[0] ?? 'Batter 1',
            nonStriker: match.teamARoster[1] ?? 'Batter 2',
            bowler: match.teamBRoster[match.teamBRoster.length - 1] ?? 'Bowler 1',
            currentOverHasBall: false,
            currentOver: match.currentOver,
            inningsComplete: false,
            matchComplete: false,
          });

      summaries.push({
        ...match,
        scoreboard,
      });
    }

    return summaries;
  }

  async getBallsSince(matchId: string, sinceSeq: number, limit = 1000): Promise<BallRecord[]> {
    const matchExists = await this.pool.query('SELECT 1 FROM matches WHERE id = $1', [matchId]);
    if (!matchExists.rowCount) {
      throw new AppError(404, `Match '${matchId}' not found`);
    }

    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 2000);
    const res = await this.pool.query<BallRow>(
      `SELECT * FROM balls
       WHERE match_id = $1 AND seq > $2
       ORDER BY seq ASC
       LIMIT $3`,
      [matchId, sinceSeq, safeLimit]
    );
    return res.rows.map(mapBallRow);
  }

  async simulateNextBall(
    matchId: string,
    overrideOutcome?: DeliveryOutcome
  ): Promise<CommittedBallEvent> {
    const client = await this.pool.connect();
    let committedEvent: CommittedBallEvent | null = null;

    try {
      await client.query('BEGIN');

      const matchRes = await client.query<MatchRow>(
        `SELECT * FROM matches WHERE id = $1 FOR UPDATE`,
        [matchId]
      );
      if (!matchRes.rowCount) {
        throw new AppError(404, `Match '${matchId}' not found`);
      }

      const match = mapMatchRow(matchRes.rows[0]);
      const lastBall = await getLatestBallInRound(client, match.id, match.matchRound);
      const innings1Total = await getInnings1Total(client, match.id, match.matchRound);

      const provisionalInnings: 1 | 2 = lastBall ? lastBall.innings : 1;
      const dismissedBatters = await getDismissedBatters(
        client,
        match.id,
        match.matchRound,
        provisionalInnings
      );

      const state = deriveNextDeliveryState({
        match,
        lastBallInRound: lastBall,
        innings1TotalRuns: innings1Total,
        dismissedBattersInInnings: dismissedBatters,
      });

      const outcome = overrideOutcome ?? rollWeightedOutcome(this.random);
      const result = applyDelivery(match, state, outcome);
      const nextSeq = match.lastSeq + 1;

      const insertRes = await client.query<BallRow>(
        `INSERT INTO balls (
           match_id, seq, match_round, innings, over_number, ball_in_over, legal_ball_in_over,
           striker, non_striker, bowler, runs_bat, runs_extras, total_runs,
           extra_type, is_legal, is_wicket, wicket_type, dismissed_batter,
           score_runs, score_wickets, score_legal_balls, commentary, commentary_source
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7,
           $8, $9, $10, $11, $12, $13,
           $14, $15, $16, $17, $18,
           $19, $20, $21, NULL, 'pending'
         )
         RETURNING *`,
        [
          match.id,
          nextSeq,
          result.ball.matchRound,
          result.ball.innings,
          result.ball.overNumber,
          result.ball.ballInOver,
          result.ball.legalBallInOver,
          result.ball.striker,
          result.ball.nonStriker,
          result.ball.bowler,
          result.ball.runsBat,
          result.ball.runsExtras,
          result.ball.totalRuns,
          result.ball.extraType,
          result.ball.isLegal,
          result.ball.isWicket,
          result.ball.wicketType,
          result.ball.dismissedBatter,
          result.ball.scoreRuns,
          result.ball.scoreWickets,
          result.ball.scoreLegalBalls,
        ]
      );

      // Update match pointer; never reset last_seq!
      await client.query(
        `UPDATE matches
         SET last_seq = $2,
             match_round = $3,
             current_innings = $4,
             current_over = $5,
             status = 'live',
             updated_at = now()
         WHERE id = $1`,
        [match.id, nextSeq, result.ball.matchRound, result.nextInnings, result.nextOver]
      );

      if ((result.overCompleted || result.inningsCompleted) && this.onOverEnded) {
        const overRunsRes = await client.query<{ runs: string }>(
          `SELECT COALESCE(SUM(total_runs), 0)::text AS runs
           FROM balls
           WHERE match_id = $1 AND match_round = $2 AND innings = $3 AND over_number = $4`,
          [match.id, result.ball.matchRound, result.ball.innings, result.ball.overNumber]
        );
        const actualRuns = Number(overRunsRes.rows[0]?.runs ?? 0);
        await this.onOverEnded(client, {
          matchId: match.id,
          matchRound: result.ball.matchRound,
          innings: result.ball.innings,
          overNumber: result.ball.overNumber,
          actualRuns,
        });
      }

      await client.query('COMMIT');

      committedEvent = {
        ball: mapBallRow(insertRes.rows[0]),
        scoreboard: result.scoreboard,
        overCompleted: result.overCompleted,
        inningsCompleted: result.inningsCompleted,
        matchCompleted: result.matchCompleted,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // Publish strictly AFTER commit so any reconnecting client sees the committed row in DB.
    if (committedEvent && this.onBallCommitted) {
      try {
        this.onBallCommitted(committedEvent);
      } catch (err) {
        console.error('[ballService] onBallCommitted listener error:', err);
      }
    }

    return committedEvent;
  }

  async pruneOldBalls(matchId: string, retentionLimit = this.retentionLimit): Promise<number> {
    const safeKeep = Math.max(500, Math.floor(retentionLimit));
    const res = await this.pool.query(
      `DELETE FROM balls b
       USING matches m
       WHERE b.match_id = m.id
         AND m.id = $1
         AND b.match_round < m.match_round
         AND b.seq <= (m.last_seq - $2)`,
      [matchId, safeKeep]
    );
    return res.rowCount ?? 0;
  }

  async updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: 'ai' | 'fallback'
  ): Promise<boolean> {
    const res = await this.pool.query(
      `UPDATE balls
       SET commentary = $3,
           commentary_source = $4
       WHERE match_id = $1 AND seq = $2`,
      [matchId, seq, commentary, source]
    );
    return (res.rowCount ?? 0) > 0;
  }
}
