import { Sparkles } from 'lucide-react';
import { BallRecord } from '../types';
import { BallChip } from './BallChip';

interface BallFeedProps {
  balls: BallRecord[];
  trimmed: boolean;
}

export function BallFeed({ balls, trimmed }: BallFeedProps) {
  if (balls.length === 0) {
    return (
      <div
        className="rounded-xl border p-8 text-center space-y-2"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <p className="text-sm font-semibold">Waiting for the first delivery</p>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          The live ball simulator emits a new delivery every 3 seconds automatically.
        </p>
      </div>
    );
  }

  return (
    <section aria-label="Ball-by-ball live feed" className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
          Ball-by-Ball Commentary ({balls.length} latest)
        </h2>
        {trimmed && (
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Showing latest 120 deliveries
          </span>
        )}
      </div>

      <div
        className="rounded-xl border divide-y overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {balls.map((ball, index) => {
          const overText = `${ball.overNumber - 1}.${
            ball.isLegal ? ball.legalBallInOver : `${ball.legalBallInOver}*`
          }`;
          return (
            <article
              key={`${ball.matchId}-${ball.seq}`}
              className={`p-3.5 sm:p-4 flex items-start gap-3 transition-colors ${
                index === 0 ? 'row-flash' : ''
              }`}
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-col items-center gap-1.5 shrink-0 w-11">
                <span
                  className="text-xs font-bold tabular-nums"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {overText}
                </span>
                <BallChip ball={ball} size="md" />
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold">
                    {ball.bowler}{' '}
                    <span className="font-normal" style={{ color: 'var(--text-muted)' }}>
                      to
                    </span>{' '}
                    {ball.striker}
                  </p>
                  <div className="flex items-center gap-1.5 text-[11px] tabular-nums">
                    <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
                      {ball.scoreRuns}/{ball.scoreWickets}
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>seq #{ball.seq}</span>
                  </div>
                </div>

                <p
                  className="text-sm leading-relaxed"
                  style={{
                    color: ball.commentary ? 'var(--text-primary)' : 'var(--text-muted)',
                  }}
                >
                  {ball.commentary ?? 'Generating live ball commentary…'}
                </p>

                <div className="flex items-center gap-2">
                  {ball.commentarySource === 'ai' ? (
                    <span
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
                      style={{
                        backgroundColor: 'var(--brand-soft)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />
                      AI
                    </span>
                  ) : ball.commentarySource === 'fallback' ? (
                    <span
                      className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider"
                      style={{
                        backgroundColor: 'var(--bg-surface-alt)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      Match Feed
                    </span>
                  ) : (
                    <span
                      className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider"
                      style={{
                        backgroundColor: 'var(--warning-bg)',
                        color: 'var(--warning-text)',
                      }}
                    >
                      Pending AI
                    </span>
                  )}
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Inn {ball.innings}
                    {ball.isWicket && ball.wicketType
                      ? ` · ${ball.wicketType.replace('_', ' ')}`
                      : ball.extraType !== 'none'
                        ? ` · ${ball.extraType}`
                        : ''}
                  </span>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
