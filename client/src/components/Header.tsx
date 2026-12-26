import { LogIn, LogOut, Moon, Radio, ShieldCheck, Sun, User, WifiOff } from 'lucide-react';
import { ThemeMode } from '../hooks/useTheme';
import { PublicUser, WsConnectionStatus } from '../types';

interface HeaderProps {
  matchId: string;
  wsStatus: WsConnectionStatus;
  lastSeq: number;
  theme: ThemeMode;
  onToggleTheme: () => void;
  user: PublicUser | null;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function Header({
  matchId,
  wsStatus,
  lastSeq,
  theme,
  onToggleTheme,
  user,
  onOpenAuth,
  onLogout,
}: HeaderProps) {
  const statusConfig: Record<
    WsConnectionStatus,
    { label: string; bg: string; color: string; pulse: boolean; icon?: 'offline' }
  > = {
    live: {
      label: 'LIVE',
      bg: 'var(--brand-soft)',
      color: 'var(--brand-text)',
      pulse: true,
    },
    connecting: {
      label: 'CONNECTING',
      bg: 'var(--warning-bg)',
      color: 'var(--warning-text)',
      pulse: false,
    },
    reconnecting: {
      label: 'RECONNECTING',
      bg: 'var(--warning-bg)',
      color: 'var(--warning-text)',
      pulse: false,
    },
    offline: {
      label: 'OFFLINE',
      bg: 'var(--wicket-bg)',
      color: 'var(--wicket-text)',
      pulse: false,
      icon: 'offline',
    },
  };

  const badge = statusConfig[wsStatus];

  return (
    <header
      className="sticky top-0 z-30 border-b"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
        boxShadow: 'var(--header-shadow)',
      }}
    >
      <div className="max-w-[1280px] mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center font-extrabold text-sm shrink-0"
            style={{
              backgroundColor: 'var(--brand-primary)',
              color: 'var(--brand-contrast)',
            }}
            aria-hidden="true"
          >
            K
          </div>
          <div className="min-w-0 flex items-center gap-2">
            <span className="font-extrabold tracking-tight text-sm sm:text-base truncate">
              Krikbuzz Live
            </span>
            <span
              className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
              style={{
                backgroundColor: 'var(--bg-surface-alt)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              {matchId}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold tracking-wide"
            style={{ backgroundColor: badge.bg, color: badge.color }}
            role="status"
            aria-live="polite"
            title={`WebSocket status: ${badge.label}, last sequence ${lastSeq}`}
          >
            {badge.icon === 'offline' ? (
              <WifiOff className="w-3 h-3" aria-hidden="true" />
            ) : badge.pulse ? (
              <span
                className="w-2 h-2 rounded-full live-dot"
                style={{ backgroundColor: 'var(--brand-primary)' }}
                aria-hidden="true"
              />
            ) : (
              <Radio className="w-3 h-3" aria-hidden="true" />
            )}
            <span>{badge.label}</span>
            <span className="hidden md:inline opacity-75 tabular-nums">#{lastSeq}</span>
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            className="kb-focus w-9 h-9 rounded-lg inline-flex items-center justify-center transition-colors border"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
            aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          >
            {theme === 'light' ? (
              <Moon className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Sun className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          {user ? (
            <div className="flex items-center gap-1.5">
              <div
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 h-9 rounded-lg text-xs font-semibold border"
                style={{
                  backgroundColor: 'var(--bg-surface-alt)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                {user.role === 'admin' ? (
                  <ShieldCheck
                    className="w-3.5 h-3.5"
                    style={{ color: 'var(--brand-primary)' }}
                    aria-hidden="true"
                  />
                ) : (
                  <User
                    className="w-3.5 h-3.5"
                    style={{ color: 'var(--text-secondary)' }}
                    aria-hidden="true"
                  />
                )}
                <span className="max-w-[110px] truncate">{user.name}</span>
                {user.role === 'admin' && (
                  <span
                    className="px-1 py-0.5 rounded text-[9px] font-bold uppercase"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      color: 'var(--brand-text)',
                    }}
                  >
                    Admin
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="kb-focus h-9 px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-semibold border transition-colors"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
                aria-label="Log out"
                title="Log out"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Log out</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="kb-focus h-9 px-3 rounded-lg inline-flex items-center gap-1.5 text-xs font-bold transition-colors"
              style={{
                backgroundColor: 'var(--brand-primary)',
                color: 'var(--brand-contrast)',
              }}
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
