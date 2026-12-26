import { Pool } from 'pg';
import { AppError } from '../middleware/errorHandler';
import {
  BallRecord,
  calculateRunRate,
  computeResultText,
  ExtraType,
  formatOvers,
} from '../core/scoring';

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number;
}

export interface OverSummaryFact {
  innings: 1 | 2;
  overNumber: number;
  bowler: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  completed: boolean;
  events: string[];
}

export interface FallOfWicketFact {
  wicketNumber: number;
  batter: string;
  wicketType: string | null;
  bowler: string;
  score: string;
  overs: string;
}

export interface InningsFactSheet {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRuns: number | null;
  extras: {
    total: number;
    wide: number;
    noball: number;
    bye: number;
    legbye: number;
  };
  batting: BatterStats[];
  topScorers: Array<{ name: string; runs: number; balls: number }>;
  bowling: BowlerStats[];
  topWicketTakers: Array<{ name: string; wickets: number; runsConceded: number }>;
  oversSummary: OverSummaryFact[];
  fallOfWickets: FallOfWicketFact[];
}

export interface MatchFactSheetMeta {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  maxOvers: number;
  matchRound: number;
  currentInnings: 1 | 2;
  currentOver: number;
  teamARoster: string[];
  teamBRoster: string[];
}

export interface MatchFactSheet {
  matchId: string;
  title: string;
  teamA: string;
  teamB: string;
  maxOvers: number;
  matchRound: number;
  currentInnings: 1 | 2;
  totalBallsRecorded: number;
  resultText: string | null;
  rosterNames: string[];
  innings: InningsFactSheet[];
  lastCompletedOver: OverSummaryFact | null;
  activeOver: OverSummaryFact | null;
  /** Compact JSON-safe subset fed to the LLM so it never sees unnecessary internal IDs. */
  promptPayload: Record<string, unknown>;
  /** Exact numeric tokens present in this fact sheet, used to verify LLM answers. */
  allowedNumbers: Set<string>;
}

export interface FactSheetRepository {
  getMatchFactSheet(matchId: string): Promise<MatchFactSheet>;
}

function formatBallChip(ball: BallRecord): string {
  if (ball.isWicket) return ball.totalRuns > 0 ? `${ball.totalRuns}+W` : 'W';
  if (ball.extraType === 'wide') return ball.runsExtras === 1 ? 'Wd' : `Wd+${ball.runsExtras - 1}`;
  if (ball.extraType === 'noball') return ball.runsBat > 0 ? `Nb+${ball.runsBat}` : 'Nb';
  if (ball.extraType === 'bye') return `B${ball.runsExtras}`;
  if (ball.extraType === 'legbye') return `Lb${ball.runsExtras}`;
  return String(ball.runsBat);
}

function collectNumbers(value: unknown, target: Set<string>): void {
  if (typeof value === 'number' && Number.isFinite(value)) {
    target.add(String(value));
    if (!Number.isInteger(value)) {
      target.add(String(Math.round(value)));
      target.add(value.toFixed(1));
      target.add(value.toFixed(2));
    }
    return;
  }
  if (typeof value === 'string') {
    const matches = value.match(/\d+(?:\.\d+)?/g);
    if (matches) {
      for (const m of matches) {
        target.add(m);
        const num = Number(m);
        if (Number.isFinite(num)) {
          target.add(String(num));
        }
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectNumbers(item, target);
    return;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectNumbers(v, target);
    }
  }
}

function buildInningsFactSheet(
  meta: MatchFactSheetMeta,
  inningsNum: 1 | 2,
  balls: BallRecord[],
  target: number | null
): InningsFactSheet {
  const battingTeam = inningsNum === 1 ? meta.teamA : meta.teamB;
  const bowlingTeam = inningsNum === 1 ? meta.teamB : meta.teamA;

  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const overMap = new Map<number, OverSummaryFact>();
  const fallOfWickets: FallOfWicketFact[] = [];
  const extras = { total: 0, wide: 0, noball: 0, bye: 0, legbye: 0 };

  const getOrCreateBatter = (name: string): BatterStats => {
    let stats = batterMap.get(name);
    if (!stats) {
      stats = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: null,
      };
      batterMap.set(name, stats);
    }
    return stats;
  };

  const getOrCreateBowler = (name: string): BowlerStats => {
    let stats = bowlerMap.get(name);
    if (!stats) {
      stats = { name, legalBalls: 0, overs: '0.0', runsConceded: 0, wickets: 0, economy: 0 };
      bowlerMap.set(name, stats);
    }
    return stats;
  };

  for (const b of balls) {
    // Batting stats (wides do not count as balls faced).
    const strikerStats = getOrCreateBatter(b.striker);
    getOrCreateBatter(b.nonStriker);
    strikerStats.runs += b.runsBat;
    if (b.extraType !== 'wide') {
      strikerStats.balls += 1;
    }
    if (b.runsBat === 4) strikerStats.fours += 1;
    if (b.runsBat === 6) strikerStats.sixes += 1;

    // Bowling stats (byes & leg-byes are NOT charged to the bowler; run-outs are NOT bowler wickets).
    const bowlerStats = getOrCreateBowler(b.bowler);
    if (b.isLegal) {
      bowlerStats.legalBalls += 1;
    }
    const bowlerRuns =
      b.extraType === 'bye' || b.extraType === 'legbye' ? 0 : b.totalRuns;
    bowlerStats.runsConceded += bowlerRuns;
    if (b.isWicket && b.wicketType !== 'run_out') {
      bowlerStats.wickets += 1;
    }

    // Extras breakdown.
    extras.total += b.runsExtras;
    if (b.extraType === 'wide') extras.wide += b.runsExtras;
    else if (b.extraType === 'noball') extras.noball += b.runsExtras;
    else if (b.extraType === 'bye') extras.bye += b.runsExtras;
    else if (b.extraType === 'legbye') extras.legbye += b.runsExtras;

    // Dismissal & fall of wickets.
    if (b.isWicket) {
      const dismissedName = b.dismissedBatter ?? b.striker;
      const dismissedStats = getOrCreateBatter(dismissedName);
      dismissedStats.out = true;
      dismissedStats.dismissal = b.wicketType ? b.wicketType.replace('_', ' ') : 'out';
      fallOfWickets.push({
        wicketNumber: fallOfWickets.length + 1,
        batter: dismissedName,
        wicketType: b.wicketType,
        bowler: b.bowler,
        score: `${b.scoreRuns}/${b.scoreWickets}`,
        overs: b.overs,
      });
    }

    // Per-over summary.
    let overSummary = overMap.get(b.overNumber);
    if (!overSummary) {
      overSummary = {
        innings: inningsNum,
        overNumber: b.overNumber,
        bowler: b.bowler,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        completed: false,
        events: [],
      };
      overMap.set(b.overNumber, overSummary);
    }
    overSummary.runs += b.totalRuns;
    if (b.isWicket) overSummary.wickets += 1;
    if (b.isLegal) overSummary.legalBalls += 1;
    if (b.isLegal && b.legalBallInOver === 6) overSummary.completed = true;
    overSummary.events.push(formatBallChip(b));
  }

  const batting = Array.from(batterMap.values())
    .map((s) => ({
      ...s,
      strikeRate: s.balls > 0 ? Number(((s.runs / s.balls) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls || a.name.localeCompare(b.name));

  const maxRuns = batting[0]?.runs ?? 0;
  const topScorers =
    batting.length > 0 && maxRuns > 0
      ? batting.filter((b) => b.runs === maxRuns).map((b) => ({
          name: b.name,
          runs: b.runs,
          balls: b.balls,
        }))
      : batting.slice(0, 1).map((b) => ({ name: b.name, runs: b.runs, balls: b.balls }));

  const bowling = Array.from(bowlerMap.values())
    .map((s) => ({
      ...s,
      overs: formatOvers(s.legalBalls),
      economy: s.legalBalls > 0 ? Number(((s.runsConceded / s.legalBalls) * 6).toFixed(2)) : 0,
    }))
    .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy || a.name.localeCompare(b.name));

  const maxWickets = bowling[0]?.wickets ?? 0;
  const topWicketTakers =
    bowling.length > 0 && maxWickets > 0
      ? bowling
          .filter((bw) => bw.wickets === maxWickets)
          .map((bw) => ({
            name: bw.name,
            wickets: bw.wickets,
            runsConceded: bw.runsConceded,
          }))
      : [];

  const oversSummary = Array.from(overMap.values()).sort((a, b) => a.overNumber - b.overNumber);
  const lastBall = balls[balls.length - 1];
  const runs = lastBall ? lastBall.scoreRuns : 0;
  const wickets = lastBall ? lastBall.scoreWickets : 0;
  const legalBalls = lastBall ? lastBall.scoreLegalBalls : 0;

  return {
    innings: inningsNum,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    target,
    requiredRuns: target !== null ? Math.max(0, target - runs) : null,
    extras,
    batting,
    topScorers,
    bowling,
    topWicketTakers,
    oversSummary,
    fallOfWickets,
  };
}

export function buildMatchFactSheet(
  meta: MatchFactSheetMeta,
  ballsInRound: BallRecord[]
): MatchFactSheet {
  const ordered = [...ballsInRound].sort((a, b) => a.seq - b.seq);
  const inn1Balls = ordered.filter((b) => b.innings === 1);
  const inn2Balls = ordered.filter((b) => b.innings === 2);

  const innings: InningsFactSheet[] = [];
  let inn1Total: number | null = null;

  if (inn1Balls.length > 0) {
    const inn1 = buildInningsFactSheet(meta, 1, inn1Balls, null);
    innings.push(inn1);
    inn1Total = inn1.runs;
  }

  let resultText: string | null = null;
  if (inn2Balls.length > 0) {
    const target = inn1Total !== null ? inn1Total + 1 : null;
    const inn2 = buildInningsFactSheet(meta, 2, inn2Balls, target);
    innings.push(inn2);
    const maxLegalBalls = meta.maxOvers * 6;
    const chaseWon = target !== null && inn2.runs >= target;
    const inn2Complete = inn2.wickets >= 10 || inn2.legalBalls >= maxLegalBalls || chaseWon;
    resultText = computeResultText(
      2,
      meta.teamA,
      meta.teamB,
      inn2.runs,
      inn2.wickets,
      target,
      inn2Complete
    );
  }

  const allOvers = innings.flatMap((inn) => inn.oversSummary);
  const completedOvers = allOvers.filter((o) => o.completed);
  const lastCompletedOver = completedOvers[completedOvers.length - 1] ?? null;
  const activeOver = allOvers[allOvers.length - 1] ?? null;

  const rosterNames = Array.from(new Set([...meta.teamARoster, ...meta.teamBRoster]));

  const promptPayload: Record<string, unknown> = {
    matchId: meta.id,
    title: meta.title,
    teams: [meta.teamA, meta.teamB],
    maxOvers: meta.maxOvers,
    currentInnings: innings[innings.length - 1]?.innings ?? meta.currentInnings,
    totalBallsRecorded: ordered.length,
    resultText,
    innings: innings.map((inn) => ({
      innings: inn.innings,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
      target: inn.target,
      requiredRuns: inn.requiredRuns,
      extras: inn.extras,
      topScorers: inn.topScorers,
      batting: inn.batting,
      topWicketTakers: inn.topWicketTakers,
      bowling: inn.bowling,
      oversSummary: inn.oversSummary,
      fallOfWickets: inn.fallOfWickets,
    })),
    lastCompletedOver,
    activeOver,
  };

  const allowedNumbers = new Set<string>(['0', '1', '2']);
  collectNumbers(promptPayload, allowedNumbers);

  return {
    matchId: meta.id,
    title: meta.title,
    teamA: meta.teamA,
    teamB: meta.teamB,
    maxOvers: meta.maxOvers,
    matchRound: meta.matchRound,
    currentInnings: (innings[innings.length - 1]?.innings ?? meta.currentInnings) as 1 | 2,
    totalBallsRecorded: ordered.length,
    resultText,
    rosterNames,
    innings,
    lastCompletedOver,
    activeOver,
    promptPayload,
    allowedNumbers,
  };
}

interface MatchMetaRow {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  max_overs: number;
  match_round: number;
  current_innings: 1 | 2;
  current_over: number;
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

export class PostgresFactSheetRepository implements FactSheetRepository {
  constructor(private readonly pool: Pool) {}

  async getMatchFactSheet(matchId: string): Promise<MatchFactSheet> {
    const matchRes = await this.pool.query<MatchMetaRow>(
      `SELECT id, title, team_a, team_b, max_overs, match_round, current_innings, current_over,
              team_a_roster, team_b_roster
       FROM matches
       WHERE id = $1`,
      [matchId]
    );
    if (!matchRes.rowCount) {
      throw new AppError(404, `Match '${matchId}' not found`);
    }

    const m = matchRes.rows[0];
    const meta: MatchFactSheetMeta = {
      id: m.id,
      title: m.title,
      teamA: m.team_a,
      teamB: m.team_b,
      maxOvers: m.max_overs,
      matchRound: m.match_round,
      currentInnings: m.current_innings,
      currentOver: m.current_over,
      teamARoster: Array.isArray(m.team_a_roster) ? m.team_a_roster : [],
      teamBRoster: Array.isArray(m.team_b_roster) ? m.team_b_roster : [],
    };

    const ballsRes = await this.pool.query<BallRow>(
      `SELECT * FROM balls
       WHERE match_id = $1 AND match_round = $2
       ORDER BY seq ASC`,
      [matchId, meta.matchRound]
    );

    const balls: BallRecord[] = ballsRes.rows.map((row) => {
      const scoreRuns = Number(row.score_runs);
      const scoreLegalBalls = Number(row.score_legal_balls);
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
    });

    return buildMatchFactSheet(meta, balls);
  }
}
