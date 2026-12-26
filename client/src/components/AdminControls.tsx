import { useState } from 'react';
import { Loader2, Play, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { SimulateOverridePayload } from '../types';

interface AdminControlsProps {
  matchId: string;
  token: string;
  onUnauthorized: () => void;
}

const PRESETS: Array<{ label: string; payload?: SimulateOverridePayload }> = [
  { label: 'Random' },
  { label: '0', payload: { runsBat: 0, extraType: 'none', isWicket: false } },
  { label: '4', payload: { runsBat: 4, extraType: 'none', isWicket: false } },
  { label: '6', payload: { runsBat: 6, extraType: 'none', isWicket: false } },
  { label: 'Wd', payload: { runsBat: 0, extraType: 'wide', isWicket: false } },
  { label: 'W', payload: { runsBat: 0, extraType: 'none', isWicket: true, wicketType: 'caught' } },
];

export function AdminControls({ matchId, token, onUnauthorized }: AdminControlsProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const trigger = async (label: string, payload?: SimulateOverridePayload) => {
    setBusy(label);
    setFeedback(null);
    try {
      const res = await api.simulateBall(matchId, token, payload);
      setFeedback({
        kind: 'ok',
        text: `Ball #${res.ball.seq} simulated (${res.scoreboard.runs}/${res.scoreboard.wickets} in ${res.scoreboard.overs} ov).`,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Simulation failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      aria-label="Admin simulation controls"
      className="rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex items-center gap-2 text-xs font-bold">
        <ShieldCheck
          className="w-4 h-4 shrink-0"
          style={{ color: 'var(--brand-primary)' }}
          aria-hidden="true"
        />
        <span>Admin Simulator</span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {PRESETS.map((preset) => {
          const isBusy = busy === preset.label;
          return (
            <button
              key={preset.label}
              type="button"
              disabled={busy !== null}
              onClick={() => void trigger(preset.label, preset.payload)}
              className="kb-focus h-8 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1 border transition-colors disabled:opacity-60"
              style={{
                backgroundColor:
                  preset.label === 'Random' ? 'var(--brand-primary)' : 'var(--bg-surface-alt)',
                color:
                  preset.label === 'Random' ? 'var(--brand-contrast)' : 'var(--text-primary)',
                borderColor:
                  preset.label === 'Random' ? 'transparent' : 'var(--border-subtle)',
              }}
            >
              {isBusy ? (
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              ) : preset.label === 'Random' ? (
                <Play className="w-3 h-3" aria-hidden="true" />
              ) : null}
              <span>{preset.label}</span>
            </button>
          );
        })}
      </div>

      {feedback && (
        <p
          className="w-full text-[11px] font-medium tabular-nums"
          style={{ color: feedback.kind === 'ok' ? 'var(--brand-text)' : 'var(--wicket-text)' }}
          role={feedback.kind === 'err' ? 'alert' : 'status'}
        >
          {feedback.text}
        </p>
      )}
    </section>
  );
}
