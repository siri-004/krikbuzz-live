import { Trophy } from 'lucide-react';
import { LeaderboardEntry, PublicUser } from '../types';

interface LeaderboardProps {
  entries: LeaderboardEntry[];
  currentUser: PublicUser | null;
  updatedAt: number;
}

export function Leaderboard({ entries, currentUser, updatedAt }: LeaderboardProps) {
  return (
    <section
      aria-label="Prediction leaderboard"
      className="rounded-xl border overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div
        className="px-4 py-3 border-b flex items-center justify-between gap-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <h2 className="text-sm font-bold flex items-center gap-2">
          <Trophy className="w-4 h-4" style={{ color: 'var(--boundary-six-text)' }} aria-hidden="true" />
          <span>Prediction Leaderboard</span>
        </h2>
        <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
          Updates live after each over
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="p-8 text-center space-y-1.5">
          <p className="text-sm font-semibold">No scored predictions yet</p>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Submit a prediction in the Predict tab — earn 10 pts for exact, 3 pts for adjacent.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table key={updatedAt} className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr
                className="text-[11px] uppercase tracking-wider border-b"
                style={{
                  backgroundColor: 'var(--bg-surface-alt)',
                  color: 'var(--text-muted)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <th scope="col" className="px-4 py-2.5 font-bold w-12">#</th>
                <th scope="col" className="px-3 py-2.5 font-bold">Fan</th>
                <th scope="col" className="px-3 py-2.5 font-bold text-right">Exact</th>
                <th scope="col" className="px-3 py-2.5 font-bold text-right">Scored</th>
                <th scope="col" className="px-4 py-2.5 font-bold text-right">Pts</th>
              </tr>
            </thead>
            <tbody className="divide-y tabular-nums" style={{ borderColor: 'var(--border-subtle)' }}>
              {entries.map((entry) => {
                const isMe = currentUser?.id === entry.userId;
                return (
                  <tr
                    key={entry.userId}
                    className={updatedAt > 0 ? 'row-flash' : ''}
                    style={{
                      backgroundColor: isMe ? 'var(--brand-soft)' : undefined,
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <td className="px-4 py-3 font-extrabold">{entry.rank}</td>
                    <td className="px-3 py-3 font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="truncate max-w-[160px] sm:max-w-[240px]">
                          {entry.name}
                        </span>
                        {isMe && (
                          <span
                            className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase"
                            style={{
                              backgroundColor: 'var(--brand-primary)',
                              color: 'var(--brand-contrast)',
                            }}
                          >
                            You
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right" style={{ color: 'var(--text-secondary)' }}>
                      {entry.exactHits}
                    </td>
                    <td className="px-3 py-3 text-right" style={{ color: 'var(--text-secondary)' }}>
                      {entry.predictionsScored}
                    </td>
                    <td className="px-4 py-3 text-right font-extrabold">{entry.points}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
