export type ExtraType = 'none' | 'wide' | 'noball' | 'bye' | 'legbye';

export type WicketType =
  | 'bowled'
  | 'caught'
  | 'lbw'
  | 'run_out'
  | 'stumped';

export interface DeliveryOutcome {
  runsBat: number;
  extraType: ExtraType;
  extraRuns?: number;
  isWicket: boolean;
  wicketType?: WicketType;
  dismissedBatter?: 'striker' | 'non_striker';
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

export interface MatchMeta {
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
}

export interface NextDeliveryState {
  matchRound: number;
  innings: 1 | 2;
  overNumber: number;
  ballInOver: number;
  legalBallsBefore: number;
  legalBallsInOverBefore: number;
  scoreRunsBefore: number;
  scoreWicketsBefore: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  battingTeam: string;
  bowlingTeam: string;
  battingRoster: string[];
  bowlingRoster: string[];
  target: number | null;
}

export interface AppliedDeliveryResult {
  ball: Omit<BallRecord, 'id' | 'seq' | 'createdAt' | 'commentary' | 'commentarySource'>;
  overCompleted: boolean;
  inningsCompleted: boolean;
  matchCompleted: boolean;
  nextInnings: 1 | 2;
  nextOver: number;
  nextMatchRound: number;
  scoreboard: ScoreboardSnapshot;
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const ballsInCurrentOver = safeBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs / legalBalls) * 6).toFixed(2));
}

export function isLegalExtraType(extraType: ExtraType): boolean {
  return extraType === 'none' || extraType === 'bye' || extraType === 'legbye';
}

export function pickBowler(bowlingRoster: string[], overNumber: number): string {
  // Rotate across the last 5 players (bowlers) in the 11-player roster.
  const startIdx = Math.max(0, bowlingRoster.length - 5);
  const bowlers = bowlingRoster.slice(startIdx);
  if (bowlers.length === 0) return 'Bowler 1';
  return bowlers[(overNumber - 1) % bowlers.length];
}

export function getTeamsForInnings(
  match: Pick<MatchMeta, 'teamA' | 'teamB' | 'teamARoster' | 'teamBRoster'>,
  innings: 1 | 2
): {
  battingTeam: string;
  bowlingTeam: string;
  battingRoster: string[];
  bowlingRoster: string[];
} {
  if (innings === 1) {
    return {
      battingTeam: match.teamA,
      bowlingTeam: match.teamB,
      battingRoster: match.teamARoster,
      bowlingRoster: match.teamBRoster,
    };
  }
  return {
    battingTeam: match.teamB,
    bowlingTeam: match.teamA,
    battingRoster: match.teamBRoster,
    bowlingRoster: match.teamARoster,
  };
}

export function computeResultText(
  innings: 1 | 2,
  teamA: string,
  teamB: string,
  runs: number,
  wickets: number,
  target: number | null,
  inningsComplete: boolean
): string | null {
  if (!inningsComplete || innings === 1 || target === null) {
    return null;
  }
  const innings1Score = target - 1;
  if (runs >= target) {
    const wicketsLeft = Math.max(0, 10 - wickets);
    return `${teamB} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
  }
  if (runs === innings1Score) {
    return 'Match tied';
  }
  const margin = innings1Score - runs;
  return `${teamA} won by ${margin} run${margin === 1 ? '' : 's'}`;
}

export function buildScoreboard(params: {
  match: MatchMeta;
  matchRound: number;
  innings: 1 | 2;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  striker: string;
  nonStriker: string;
  bowler: string;
  currentOverHasBall: boolean;
  currentOver: number;
  inningsComplete: boolean;
  matchComplete: boolean;
}): ScoreboardSnapshot {
  const { battingTeam, bowlingTeam } = getTeamsForInnings(params.match, params.innings);
  const maxLegalBalls = params.match.maxOvers * 6;
  const ballsRemaining = Math.max(0, maxLegalBalls - params.legalBalls);
  const requiredRuns =
    params.innings === 2 && params.target !== null
      ? Math.max(0, params.target - params.runs)
      : null;

  const nextPredictableOver = params.inningsComplete
    ? 1
    : Math.min(
        params.match.maxOvers,
        params.currentOverHasBall ? params.currentOver + 1 : params.currentOver
      );

  return {
    matchRound: params.matchRound,
    innings: params.innings,
    battingTeam,
    bowlingTeam,
    runs: params.runs,
    wickets: params.wickets,
    legalBalls: params.legalBalls,
    overs: formatOvers(params.legalBalls),
    runRate: calculateRunRate(params.runs, params.legalBalls),
    maxOvers: params.match.maxOvers,
    target: params.innings === 2 ? params.target : null,
    requiredRuns,
    ballsRemaining,
    currentOver: params.currentOver,
    nextPredictableOver,
    striker: params.striker,
    nonStriker: params.nonStriker,
    bowler: params.bowler,
    inningsComplete: params.inningsComplete,
    matchComplete: params.matchComplete,
    resultText: computeResultText(
      params.innings,
      params.match.teamA,
      params.match.teamB,
      params.runs,
      params.wickets,
      params.target,
      params.inningsComplete
    ),
  };
}

export function deriveNextDeliveryState(params: {
  match: MatchMeta;
  lastBallInRound: BallRecord | null;
  innings1TotalRuns: number | null;
  dismissedBattersInInnings: string[];
}): NextDeliveryState {
  const { match, lastBallInRound, innings1TotalRuns, dismissedBattersInInnings } = params;
  const maxLegalBalls = match.maxOvers * 6;

  // Determine whether we are starting fresh, continuing, switching innings, or looping round.
  let matchRound = match.matchRound;
  let innings: 1 | 2 = 1;
  let continueSameInnings = false;

  if (lastBallInRound) {
    const prevTarget = innings1TotalRuns !== null ? innings1TotalRuns + 1 : null;
    const innings1Done =
      lastBallInRound.innings === 1 &&
      (lastBallInRound.scoreWickets >= 10 || lastBallInRound.scoreLegalBalls >= maxLegalBalls);
    const innings2Done =
      lastBallInRound.innings === 2 &&
      (lastBallInRound.scoreWickets >= 10 ||
        lastBallInRound.scoreLegalBalls >= maxLegalBalls ||
        (prevTarget !== null && lastBallInRound.scoreRuns >= prevTarget));

    if (innings1Done) {
      innings = 2;
      continueSameInnings = false;
    } else if (innings2Done) {
      matchRound = lastBallInRound.matchRound + 1;
      innings = 1;
      continueSameInnings = false;
    } else {
      innings = lastBallInRound.innings;
      continueSameInnings = true;
    }
  }

  const { battingTeam, bowlingTeam, battingRoster, bowlingRoster } = getTeamsForInnings(
    match,
    innings
  );
  const target = innings === 2 && innings1TotalRuns !== null ? innings1TotalRuns + 1 : null;

  if (!continueSameInnings || !lastBallInRound) {
    return {
      matchRound,
      innings,
      overNumber: 1,
      ballInOver: 1,
      legalBallsBefore: 0,
      legalBallsInOverBefore: 0,
      scoreRunsBefore: 0,
      scoreWicketsBefore: 0,
      striker: battingRoster[0] ?? 'Batter 1',
      nonStriker: battingRoster[1] ?? 'Batter 2',
      bowler: pickBowler(bowlingRoster, 1),
      battingTeam,
      bowlingTeam,
      battingRoster,
      bowlingRoster,
      target,
    };
  }

  const prev = lastBallInRound;
  const overJustEnded = prev.isLegal && prev.legalBallInOver === 6;

  // Compute batters on crease after the previous ball.
  let striker = prev.striker;
  let nonStriker = prev.nonStriker;
  if (prev.isWicket) {
    const dismissedSet = new Set(dismissedBattersInInnings);
    const nextBatter =
      battingRoster.find(
        (name) => name !== prev.striker && name !== prev.nonStriker && !dismissedSet.has(name)
      ) ?? 'Tailender';
    if (prev.dismissedBatter === prev.nonStriker) {
      nonStriker = nextBatter;
    } else {
      striker = nextBatter;
    }
  }

  // Rotate strike on odd runs scored off bat or bye/legbye (excluding wide penalty run).
  const runsForRotation =
    prev.extraType === 'wide'
      ? Math.max(0, prev.runsExtras - 1)
      : prev.extraType === 'noball'
        ? prev.runsBat
        : prev.totalRuns;
  if (runsForRotation % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  // Swap strike again at the end of a completed legal over.
  if (overJustEnded) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  const overNumber = overJustEnded ? prev.overNumber + 1 : prev.overNumber;
  const ballInOver = overJustEnded ? 1 : prev.ballInOver + 1;
  const legalBallsInOverBefore = overJustEnded ? 0 : prev.legalBallInOver;

  return {
    matchRound,
    innings,
    overNumber,
    ballInOver,
    legalBallsBefore: prev.scoreLegalBalls,
    legalBallsInOverBefore,
    scoreRunsBefore: prev.scoreRuns,
    scoreWicketsBefore: prev.scoreWickets,
    striker,
    nonStriker,
    bowler: pickBowler(bowlingRoster, overNumber),
    battingTeam,
    bowlingTeam,
    battingRoster,
    bowlingRoster,
    target,
  };
}

export function applyDelivery(
  match: MatchMeta,
  state: NextDeliveryState,
  outcome: DeliveryOutcome
): AppliedDeliveryResult {
  const extraType: ExtraType = outcome.extraType;
  const isLegal = isLegalExtraType(extraType);

  let runsBat = 0;
  let runsExtras = 0;
  const extraRuns = Math.max(0, Math.floor(outcome.extraRuns ?? 0));

  if (extraType === 'none') {
    runsBat = Math.max(0, Math.floor(outcome.runsBat));
    runsExtras = 0;
  } else if (extraType === 'wide') {
    runsBat = 0;
    runsExtras = 1 + extraRuns;
  } else if (extraType === 'noball') {
    runsBat = Math.max(0, Math.floor(outcome.runsBat));
    runsExtras = 1 + extraRuns;
  } else {
    // bye or legbye
    runsBat = 0;
    runsExtras = Math.max(0, extraRuns > 0 ? extraRuns : outcome.runsBat);
  }

  const totalRuns = runsBat + runsExtras;

  // On a wide or no-ball, only run-out or stumped (on wide) are legal cricket dismissals.
  const canTakeWicket =
    extraType === 'none' ||
    extraType === 'bye' ||
    extraType === 'legbye' ||
    outcome.wicketType === 'run_out' ||
    (extraType === 'wide' && outcome.wicketType === 'stumped');

  const isWicket = Boolean(outcome.isWicket && canTakeWicket && state.scoreWicketsBefore < 10);
  const wicketType = isWicket ? (outcome.wicketType ?? 'caught') : null;
  const dismissedBatter = isWicket
    ? outcome.dismissedBatter === 'non_striker'
      ? state.nonStriker
      : state.striker
    : null;

  const scoreRuns = state.scoreRunsBefore + totalRuns;
  const scoreWickets = state.scoreWicketsBefore + (isWicket ? 1 : 0);
  const scoreLegalBalls = state.legalBallsBefore + (isLegal ? 1 : 0);
  const legalBallInOver = isLegal ? state.legalBallsInOverBefore + 1 : state.legalBallsInOverBefore;

  const maxLegalBalls = match.maxOvers * 6;
  const overCompleted = isLegal && legalBallInOver === 6;
  const chaseWon = state.innings === 2 && state.target !== null && scoreRuns >= state.target;
  const inningsCompleted = scoreWickets >= 10 || scoreLegalBalls >= maxLegalBalls || chaseWon;
  const matchCompleted = state.innings === 2 && inningsCompleted;

  const nextMatchRound = state.matchRound;
  const nextInnings: 1 | 2 = inningsCompleted && state.innings === 1 ? 2 : state.innings;
  const nextOver =
    inningsCompleted
      ? state.innings === 1
        ? 1
        : state.overNumber
      : overCompleted
        ? state.overNumber + 1
        : state.overNumber;

  const overs = formatOvers(scoreLegalBalls);
  const runRate = calculateRunRate(scoreRuns, scoreLegalBalls);

  const scoreboard = buildScoreboard({
    match,
    matchRound: state.matchRound,
    innings: state.innings,
    runs: scoreRuns,
    wickets: scoreWickets,
    legalBalls: scoreLegalBalls,
    target: state.target,
    striker: state.striker,
    nonStriker: state.nonStriker,
    bowler: state.bowler,
    currentOverHasBall: !overCompleted,
    currentOver: nextOver,
    inningsComplete: inningsCompleted,
    matchComplete: matchCompleted,
  });

  return {
    ball: {
      matchId: match.id,
      matchRound: state.matchRound,
      innings: state.innings,
      overNumber: state.overNumber,
      ballInOver: state.ballInOver,
      legalBallInOver,
      striker: state.striker,
      nonStriker: state.nonStriker,
      bowler: state.bowler,
      runsBat,
      runsExtras,
      totalRuns,
      extraType,
      isLegal,
      isWicket,
      wicketType,
      dismissedBatter,
      scoreRuns,
      scoreWickets,
      scoreLegalBalls,
      overs,
      runRate,
    },
    overCompleted,
    inningsCompleted,
    matchCompleted,
    nextInnings,
    nextOver,
    nextMatchRound,
    scoreboard,
  };
}

export function rollWeightedOutcome(random: () => number = Math.random): DeliveryOutcome {
  const r = random();
  if (r < 0.30) return { runsBat: 0, extraType: 'none', isWicket: false };
  if (r < 0.57) return { runsBat: 1, extraType: 'none', isWicket: false };
  if (r < 0.68) return { runsBat: 2, extraType: 'none', isWicket: false };
  if (r < 0.70) return { runsBat: 3, extraType: 'none', isWicket: false };
  if (r < 0.82) return { runsBat: 4, extraType: 'none', isWicket: false };
  if (r < 0.89) return { runsBat: 6, extraType: 'none', isWicket: false };
  if (r < 0.92) return { runsBat: 0, extraType: 'wide', extraRuns: 0, isWicket: false };
  if (r < 0.94) return { runsBat: random() < 0.4 ? 1 : 0, extraType: 'noball', isWicket: false };
  if (r < 0.955) return { runsBat: 0, extraType: 'legbye', extraRuns: 1, isWicket: false };

  const wickets: WicketType[] = ['caught', 'bowled', 'lbw', 'run_out', 'stumped'];
  const wicketType = wickets[Math.floor(random() * wickets.length) % wickets.length];
  return {
    runsBat: 0,
    extraType: 'none',
    isWicket: true,
    wicketType,
    dismissedBatter: 'striker',
  };
}
