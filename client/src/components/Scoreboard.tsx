import { BallRecord, MatchSummary, ScoreboardSnapshot } from '../types';
import { BallChip } from './BallChip';

interface ScoreboardProps {
  match: MatchSummary;
  scoreboard: ScoreboardSnapshot;
  balls: BallRecord[];
}

export function Scoreboard({ match, scoreboard, balls }: ScoreboardProps) {
  const currentOverNumber =
    balls.length > 0 &&
    balls[0].matchRound === scoreboard.matchRound &&
    balls[0].innings === scoreboard.innings
      ? balls[0].overNumber
      : scoreboard.currentOver;

  const currentOverBalls = balls
    .filter(
      (b) =>
        b.matchRound === scoreboard.matchRound &&
        b.innings === scoreboard.innings &&
        b.overNumber === currentOverNumber
    )
    .sort((a, b) => a.seq - b.seq);

  return (
    <section
      aria-label="Live match scoreboard"
      className="rounded-xl border overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="h-[3px] w-full" style={{ backgroundColor: 'var(--brand-primary)' }} />

      <div className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-bold tracking-tight truncate">
              {match.title}
            </h1>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              {scoreboard.battingTeam} batting vs {scoreboard.bowlingTeam}
            </p>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] font-semibold tabular-nums">
            <span
              className="px-2 py-0.5 rounded-full"
              style={{
                backgroundColor: 'var(--bg-surface-alt)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              Inn {scoreboard.innings} · T{scoreboard.maxOvers}
            </span>
            <span
              className="px-2 py-0.5 rounded-full"
              style={{
                backgroundColor: 'var(--bg-surface-alt)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              Round {scoreboard.matchRound}
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex items-baseline gap-3">
            <div
              className="text-4xl sm:text-[44px] leading-none font-extrabold tracking-tight tabular-nums"
              aria-live="polite"
              aria-atomic="true"
            >
              {scoreboard.runs}/{scoreboard.wickets}
            </div>
            <div className="flex flex-col">
              <span
                className="text-sm sm:text-base font-bold tabular-nums"
                style={{ color: 'var(--text-secondary)' }}
              >
                {scoreboard.overs} / {scoreboard.maxOvers} ov
              </span>
              <span className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                CRR <strong style={{ color: 'var(--text-primary)' }}>{scoreboard.runRate.toFixed(2)}</strong>
              </span>
            </div>
          </div>

          {scoreboard.innings === 2 && scoreboard.target !== null && (
            <div
              className="px-3 py-2 rounded-lg text-xs font-semibold tabular-nums border self-start sm:self-end"
              style={{
                backgroundColor: 'var(--brand-soft)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--brand-text)',
              }}
            >
              Target {scoreboard.target} · Need {scoreboard.requiredRuns ?? 0} off{' '}
              {scoreboard.ballsRemaining} ball{scoreboard.ballsRemaining === 1 ? '' : 's'}
            </div>
          )}
        </div>

        {scoreboard.resultText && (
          <div
            className="px-3 py-2 rounded-lg text-xs sm:text-sm font-bold"
            style={{
              backgroundColor: 'var(--boundary-six-bg)',
              color: 'var(--boundary-six-text)',
            }}
            role="status"
          >
            {scoreboard.resultText} — next demo round starts automatically.
          </div>
        )}

        <div
          className="pt-3 border-t flex flex-col md:flex-row md:items-center justify-between gap-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span>
              <span style={{ color: 'var(--text-muted)' }}>Striker </span>
              <strong className="font-semibold">{scoreboard.striker}*</strong>
            </span>
            <span>
              <span style={{ color: 'var(--text-muted)' }}>Non-striker </span>
              <strong className="font-semibold">{scoreboard.nonStriker}</strong>
            </span>
            <span>
              <span style={{ color: 'var(--text-muted)' }}>Bowler </span>
              <strong className="font-semibold">{scoreboard.bowler}</strong>
            </span>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <span
              className="text-[11px] font-bold uppercase tracking-wider shrink-0"
              style={{ color: 'var(--text-muted)' }}
            >
              Ov {currentOverNumber}
            </span>
            <div className="flex items-center gap-1.5 overflow-x-auto kb-scroll py-0.5">
              {currentOverBalls.length === 0 ? (
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Waiting for delivery…
                </span>
              ) : (
                currentOverBalls.map((ball) => <BallChip key={ball.seq} ball={ball} size="sm" />)
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
