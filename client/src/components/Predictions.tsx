import { useState } from 'react';
import { CheckCircle2, Clock, Loader2, Lock, Target } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { PredictionBucket, PredictionRecord, ScoreboardSnapshot } from '../types';

interface PredictionsProps {
  matchId: string;
  scoreboard: ScoreboardSnapshot;
  token: string | null;
  myPredictions: PredictionRecord[];
  onPredictionCreated: (prediction: PredictionRecord) => void;
  onOpenAuth: () => void;
  onUnauthorized: () => void;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 runs', hint: 'Tight / wicket over' },
  { value: '6-10', label: '6–10 runs', hint: 'Balanced over' },
  { value: '11+', label: '11+ runs', hint: 'Big hitting over' },
];

export function Predictions({
  matchId,
  scoreboard,
  token,
  myPredictions,
  onPredictionCreated,
  onOpenAuth,
  onUnauthorized,
}: PredictionsProps) {
  const [submitting, setSubmitting] = useState<PredictionBucket | null>(null);
  const [feedback, setFeedback] = useState<{
    kind: 'ok' | 'err';
    text: string;
    targetKey?: string;
  } | null>(null);

  const targetInnings: 1 | 2 = scoreboard.inningsComplete
    ? scoreboard.innings === 1
      ? 2
      : 1
    : scoreboard.innings;
  const targetOver = scoreboard.nextPredictableOver;
  const targetRound =
    scoreboard.matchComplete ? scoreboard.matchRound + 1 : scoreboard.matchRound;
  const activeTargetKey = `${targetRound}-${targetInnings}-${targetOver}`;

  const existingForTarget = myPredictions.find(
    (p) =>
      p.matchRound === targetRound &&
      p.innings === targetInnings &&
      p.over === targetOver
  );

  // Hide stale "Locked ..." confirmation once the over has scored or moved on.
  const visibleFeedback =
    feedback &&
    (feedback.kind === 'err' ||
      (feedback.targetKey === activeTargetKey && !existingForTarget?.scored))
      ? feedback
      : null;

  const handlePredict = async (bucket: PredictionBucket) => {
    if (!token) {
      onOpenAuth();
      return;
    }

    setSubmitting(bucket);
    setFeedback(null);
    try {
      const res = await api.submitPrediction(
        matchId,
        { innings: targetInnings, over: targetOver, bucket },
        token
      );
      onPredictionCreated(res.prediction);
      setFeedback({
        kind: 'ok',
        targetKey: activeTargetKey,
        text: `Locked "${bucket}" for Innings ${targetInnings}, Over ${targetOver}. Points award automatically when the over ends.`,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to submit prediction.',
      });
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="space-y-4">
      <section
        aria-label="Submit over prediction"
        className="rounded-xl border p-4 sm:p-5 space-y-4"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="text-sm sm:text-base font-bold flex items-center gap-2">
              <Target className="w-4 h-4" style={{ color: 'var(--brand-primary)' }} aria-hidden="true" />
              <span>Predict Runs — Innings {targetInnings}, Over {targetOver}</span>
            </h2>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              One pick per over. Locks automatically the moment the first ball of Over {targetOver} is bowled.
            </p>
          </div>
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold"
            style={{
              backgroundColor: existingForTarget ? 'var(--brand-soft)' : 'var(--bg-surface-alt)',
              color: existingForTarget ? 'var(--brand-text)' : 'var(--text-secondary)',
            }}
          >
            {existingForTarget ? (
              <>
                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                Locked: {existingForTarget.bucket}
              </>
            ) : (
              <>
                <Clock className="w-3 h-3" aria-hidden="true" />
                Open
              </>
            )}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {BUCKETS.map((b) => {
            const isPicked = existingForTarget?.bucket === b.value;
            const isBusy = submitting === b.value;
            const disabled = Boolean(existingForTarget) || submitting !== null;

            return (
              <button
                key={b.value}
                type="button"
                disabled={disabled}
                onClick={() => void handlePredict(b.value)}
                className="kb-focus rounded-lg border p-3.5 text-left transition-colors disabled:opacity-70"
                style={{
                  backgroundColor: isPicked ? 'var(--brand-soft)' : 'var(--bg-surface-alt)',
                  borderColor: isPicked ? 'var(--brand-primary)' : 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-extrabold tabular-nums">{b.label}</span>
                  {isBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" style={{ color: 'var(--brand-primary)' }} aria-hidden="true" />
                  ) : isPicked ? (
                    <Lock className="w-3.5 h-3.5" style={{ color: 'var(--brand-primary)' }} aria-hidden="true" />
                  ) : null}
                </div>
                <p className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                  {b.hint}
                </p>
              </button>
            );
          })}
        </div>

        {!token && (
          <div
            className="rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs border"
            style={{
              backgroundColor: 'var(--bg-surface-alt)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <span style={{ color: 'var(--text-secondary)' }}>
              Sign in as a fan to lock your prediction and climb the leaderboard.
            </span>
            <button
              type="button"
              onClick={onOpenAuth}
              className="kb-focus px-3 py-1.5 rounded-md font-bold text-xs"
              style={{
                backgroundColor: 'var(--brand-primary)',
                color: 'var(--brand-contrast)',
              }}
            >
              Sign In
            </button>
          </div>
        )}

        {visibleFeedback && (
          <p
            className="rounded-lg px-3 py-2 text-xs font-medium"
            style={{
              backgroundColor: visibleFeedback.kind === 'ok' ? 'var(--brand-soft)' : 'var(--wicket-bg)',
              color: visibleFeedback.kind === 'ok' ? 'var(--brand-text)' : 'var(--wicket-text)',
            }}
            role={visibleFeedback.kind === 'err' ? 'alert' : 'status'}
          >
            {visibleFeedback.text}
          </p>
        )}

        <div
          className="pt-3 border-t flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
        >
          <span><strong style={{ color: 'var(--text-primary)' }}>10 pts</strong> exact bucket</span>
          <span><strong style={{ color: 'var(--text-primary)' }}>3 pts</strong> adjacent bucket</span>
          <span><strong style={{ color: 'var(--text-primary)' }}>0 pts</strong> miss</span>
        </div>
      </section>

      {token && (
        <section
          aria-label="Your prediction history"
          className="rounded-xl border overflow-hidden"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div
            className="px-4 py-3 border-b"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
              Your Predictions ({myPredictions.length})
            </h3>
          </div>

          {myPredictions.length === 0 ? (
            <p className="p-5 text-xs text-center" style={{ color: 'var(--text-secondary)' }}>
              No predictions submitted yet. Pick a bucket for Over {targetOver} above!
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {myPredictions.slice(0, 15).map((p) => (
                <div
                  key={p.id}
                  className="px-4 py-3 flex items-center justify-between gap-2 text-xs tabular-nums"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="space-y-0.5">
                    <p className="font-semibold">
                      Rd {p.matchRound} · Inn {p.innings} · Over {p.over}
                    </p>
                    <p style={{ color: 'var(--text-secondary)' }}>
                      Picked <strong>{p.bucket}</strong>
                      {p.scored && p.actualRuns !== null
                        ? ` · Actual ${p.actualRuns} (${p.actualBucket})`
                        : ' · Waiting for over to finish'}
                    </p>
                  </div>
                  <span
                    className="px-2 py-0.5 rounded-full font-bold text-[11px] shrink-0"
                    style={{
                      backgroundColor: !p.scored
                        ? 'var(--warning-bg)'
                        : p.points === 10
                          ? 'var(--brand-soft)'
                          : p.points === 3
                            ? 'var(--boundary-six-bg)'
                            : 'var(--bg-surface-alt)',
                      color: !p.scored
                        ? 'var(--warning-text)'
                        : p.points === 10
                          ? 'var(--brand-text)'
                          : p.points === 3
                            ? 'var(--boundary-six-text)'
                            : 'var(--text-muted)',
                    }}
                  >
                    {p.scored ? `+${p.points ?? 0} pts` : 'Pending'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
