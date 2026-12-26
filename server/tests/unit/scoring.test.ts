import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyDelivery,
  BallRecord,
  calculateRunRate,
  deriveNextDeliveryState,
  formatOvers,
  MatchMeta,
} from '../../src/core/scoring';

function createMatch(maxOvers = 2): MatchMeta {
  return {
    id: 'demo',
    title: 'Test Match',
    teamA: 'Team Alpha',
    teamB: 'Team Beta',
    status: 'live',
    maxOvers,
    matchRound: 1,
    currentInnings: 1,
    currentOver: 1,
    lastSeq: 0,
    teamARoster: Array.from({ length: 11 }, (_, i) => `Alpha ${i + 1}`),
    teamBRoster: Array.from({ length: 11 }, (_, i) => `Beta ${i + 1}`),
  };
}

function toBallRecord(
  match: MatchMeta,
  seq: number,
  applied: ReturnType<typeof applyDelivery>['ball']
): BallRecord {
  return {
    ...applied,
    seq,
    commentary: null,
    commentarySource: 'pending',
    createdAt: new Date().toISOString(),
  };
}

describe('Cricket scoring utilities', () => {
  it('formats overs accurately without ever showing x.6', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(1), '0.1');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(11), '1.5');
    assert.equal(formatOvers(12), '2.0');
  });

  it('calculates run rate safely when legalBalls is 0', () => {
    assert.equal(calculateRunRate(0, 0), 0);
    assert.equal(calculateRunRate(1, 0), 0);
    assert.equal(calculateRunRate(6, 6), 6);
    assert.equal(calculateRunRate(10, 6), 10);
    assert.equal(calculateRunRate(7, 3), 14);
    assert.equal(calculateRunRate(5, 4), 7.5);
  });

  it('handles wides and no-balls without incrementing legal ball count or over count', () => {
    const match = createMatch(2);

    // Ball 1: Wide
    const s1 = deriveNextDeliveryState({
      match,
      lastBallInRound: null,
      innings1TotalRuns: null,
      dismissedBattersInInnings: [],
    });
    const wideRes = applyDelivery(match, s1, { runsBat: 4, extraType: 'wide', isWicket: false });
    assert.equal(wideRes.ball.isLegal, false);
    assert.equal(wideRes.ball.runsBat, 0);
    assert.equal(wideRes.ball.runsExtras, 1);
    assert.equal(wideRes.ball.scoreRuns, 1);
    assert.equal(wideRes.ball.scoreLegalBalls, 0);
    assert.equal(wideRes.ball.legalBallInOver, 0);
    assert.equal(wideRes.ball.overs, '0.0');
    assert.equal(wideRes.ball.runRate, 0);

    // Ball 2: No-ball hit for 4
    const b1 = toBallRecord(match, 1, wideRes.ball);
    const s2 = deriveNextDeliveryState({
      match,
      lastBallInRound: b1,
      innings1TotalRuns: null,
      dismissedBattersInInnings: [],
    });
    const nbRes = applyDelivery(match, s2, { runsBat: 4, extraType: 'noball', isWicket: false });
    assert.equal(nbRes.ball.isLegal, false);
    assert.equal(nbRes.ball.runsBat, 4);
    assert.equal(nbRes.ball.runsExtras, 1);
    assert.equal(nbRes.ball.totalRuns, 5);
    assert.equal(nbRes.ball.scoreRuns, 6);
    assert.equal(nbRes.ball.scoreLegalBalls, 0);
    assert.equal(nbRes.ball.ballInOver, 2);
    assert.equal(nbRes.ball.overNumber, 1);

    // Ball 3: Leg-bye (IS legal)
    const b2 = toBallRecord(match, 2, nbRes.ball);
    const s3 = deriveNextDeliveryState({
      match,
      lastBallInRound: b2,
      innings1TotalRuns: null,
      dismissedBattersInInnings: [],
    });
    const lbRes = applyDelivery(match, s3, {
      runsBat: 0,
      extraType: 'legbye',
      extraRuns: 2,
      isWicket: false,
    });
    assert.equal(lbRes.ball.isLegal, true);
    assert.equal(lbRes.ball.runsBat, 0);
    assert.equal(lbRes.ball.runsExtras, 2);
    assert.equal(lbRes.ball.scoreRuns, 8);
    assert.equal(lbRes.ball.scoreLegalBalls, 1);
    assert.equal(lbRes.ball.legalBallInOver, 1);
    assert.equal(lbRes.ball.overs, '0.1');
  });

  it('prevents invalid dismissals on no-balls but allows run-out and stumped on wide', () => {
    const match = createMatch(2);
    const state = deriveNextDeliveryState({
      match,
      lastBallInRound: null,
      innings1TotalRuns: null,
      dismissedBattersInInnings: [],
    });

    const bowledOnNb = applyDelivery(match, state, {
      runsBat: 0,
      extraType: 'noball',
      isWicket: true,
      wicketType: 'bowled',
    });
    assert.equal(bowledOnNb.ball.isWicket, false);

    const runOutOnNb = applyDelivery(match, state, {
      runsBat: 0,
      extraType: 'noball',
      isWicket: true,
      wicketType: 'run_out',
    });
    assert.equal(runOutOnNb.ball.isWicket, true);

    const stumpedOnWide = applyDelivery(match, state, {
      runsBat: 0,
      extraType: 'wide',
      isWicket: true,
      wicketType: 'stumped',
    });
    assert.equal(stumpedOnWide.ball.isWicket, true);
  });

  it('rotates strike on odd runs and swaps again at the end of a completed over', () => {
    const match = createMatch(2);
    let lastBall: BallRecord | null = null;
    const dismissed: string[] = [];

    // 5 dot balls, then a single on the 6th ball (odd run + end of over = striker stays same!).
    for (let i = 1; i <= 6; i++) {
      const state = deriveNextDeliveryState({
        match,
        lastBallInRound: lastBall,
        innings1TotalRuns: null,
        dismissedBattersInInnings: dismissed,
      });
      const res = applyDelivery(match, state, {
        runsBat: i === 6 ? 1 : 0,
        extraType: 'none',
        isWicket: false,
      });
      lastBall = toBallRecord(match, i, res.ball);
      if (i === 5) assert.equal(res.ball.overs, '0.5');
      if (i === 6) {
        assert.equal(res.ball.overs, '1.0');
        assert.equal(res.overCompleted, true);
        assert.equal(res.nextOver, 2);
      }
    }

    const nextOverState = deriveNextDeliveryState({
      match,
      lastBallInRound: lastBall,
      innings1TotalRuns: null,
      dismissedBattersInInnings: dismissed,
    });
    assert.equal(nextOverState.overNumber, 2);
    assert.equal(nextOverState.ballInOver, 1);
    assert.equal(nextOverState.striker, 'Alpha 1');
    assert.equal(nextOverState.nonStriker, 'Alpha 2');
    assert.notEqual(nextOverState.bowler, lastBall!.bowler);
  });

  it('transitions innings 1 to innings 2, resolves chase win, and loops to next matchRound', () => {
    const match = createMatch(1); // 1 over per innings
    let lastBall: BallRecord | null = null;
    const dismissed: string[] = [];
    let seq = 0;

    // Innings 1: 6 legal balls scoring 1 run each => total 6
    for (let i = 0; i < 6; i++) {
      const state = deriveNextDeliveryState({
        match,
        lastBallInRound: lastBall,
        innings1TotalRuns: null,
        dismissedBattersInInnings: dismissed,
      });
      const res = applyDelivery(match, state, { runsBat: 1, extraType: 'none', isWicket: false });
      seq += 1;
      lastBall = toBallRecord(match, seq, res.ball);
      if (i === 5) {
        assert.equal(res.inningsCompleted, true);
        assert.equal(res.nextInnings, 2);
      }
    }

    // Innings 2: Team Beta hits a 6 then a 1 => target 7 reached on ball 2!
    const s2a = deriveNextDeliveryState({
      match,
      lastBallInRound: lastBall,
      innings1TotalRuns: 6,
      dismissedBattersInInnings: [],
    });
    assert.equal(s2a.innings, 2);
    assert.equal(s2a.target, 7);
    assert.equal(s2a.battingTeam, 'Team Beta');

    const r2a = applyDelivery(match, s2a, { runsBat: 6, extraType: 'none', isWicket: false });
    seq += 1;
    lastBall = toBallRecord(match, seq, r2a.ball);
    assert.equal(r2a.matchCompleted, false);

    const s2b = deriveNextDeliveryState({
      match,
      lastBallInRound: lastBall,
      innings1TotalRuns: 6,
      dismissedBattersInInnings: [],
    });
    const r2b = applyDelivery(match, s2b, { runsBat: 1, extraType: 'none', isWicket: false });
    seq += 1;
    lastBall = toBallRecord(match, seq, r2b.ball);
    assert.equal(r2b.inningsCompleted, true);
    assert.equal(r2b.matchCompleted, true);
    assert.equal(r2b.scoreboard.resultText, 'Team Beta won by 10 wickets');

    // Next delivery loops cleanly to matchRound = 2, innings = 1, over = 1, score = 0/0.
    const nextRoundState = deriveNextDeliveryState({
      match: { ...match, lastSeq: seq },
      lastBallInRound: lastBall,
      innings1TotalRuns: 6,
      dismissedBattersInInnings: [],
    });
    assert.equal(nextRoundState.matchRound, 2);
    assert.equal(nextRoundState.innings, 1);
    assert.equal(nextRoundState.overNumber, 1);
    assert.equal(nextRoundState.scoreRunsBefore, 0);
    assert.equal(nextRoundState.scoreWicketsBefore, 0);
  });

  it('ends innings 1 early on 10 wickets', () => {
    const match = createMatch(10);
    let lastBall: BallRecord | null = null;
    const dismissed: string[] = [];

    for (let i = 1; i <= 10; i++) {
      const state = deriveNextDeliveryState({
        match,
        lastBallInRound: lastBall,
        innings1TotalRuns: null,
        dismissedBattersInInnings: dismissed,
      });
      const res = applyDelivery(match, state, {
        runsBat: 0,
        extraType: 'none',
        isWicket: true,
        wicketType: 'bowled',
      });
      if (res.ball.dismissedBatter) dismissed.push(res.ball.dismissedBatter);
      lastBall = toBallRecord(match, i, res.ball);
      if (i < 10) {
        assert.equal(res.inningsCompleted, false);
      } else {
        assert.equal(res.ball.scoreWickets, 10);
        assert.equal(res.inningsCompleted, true);
        assert.equal(res.nextInnings, 2);
      }
    }
  });
});
