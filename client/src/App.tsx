import { useEffect, useState } from 'react';
import {
  Activity,
  Loader2,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Target,
  Trophy,
} from 'lucide-react';
import { AdminControls } from './components/AdminControls';
import { AskMatch } from './components/AskMatch';
import { AuthModal } from './components/AuthModal';
import { BallFeed } from './components/BallFeed';
import { FanChat } from './components/FanChat';
import { Header } from './components/Header';
import { Leaderboard } from './components/Leaderboard';
import { Predictions } from './components/Predictions';
import { Scoreboard } from './components/Scoreboard';
import { useAuth } from './hooks/useAuth';
import { useMatchLive } from './hooks/useMatchLive';
import { useTheme } from './hooks/useTheme';

const DEMO_MATCH_ID = 'demo';
const DESKTOP_MEDIA_QUERY = '(min-width: 1024px)';

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia(DESKTOP_MEDIA_QUERY).matches : true
  );

  useEffect(() => {
    const mql = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

type MainTab = 'feed' | 'predict' | 'board';
type RailTab = 'chat' | 'ask';
type MobileTab = MainTab | RailTab;

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const { token, user, login, signup, logout } = useAuth();
  const isDesktop = useIsDesktop();
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [mainTab, setMainTab] = useState<MainTab>('feed');
  const [railTab, setRailTab] = useState<RailTab>('chat');
  const [mobileTab, setMobileTab] = useState<MobileTab>('feed');

  const handleUnauthorized = () => {
    logout();
    setAuthModalOpen(true);
  };

  const live = useMatchLive(DEMO_MATCH_ID, token, handleUnauthorized);

  const mainTabs: Array<{ id: MainTab; label: string; icon: typeof Activity }> = [
    { id: 'feed', label: 'Live Feed', icon: Activity },
    { id: 'predict', label: 'Predict', icon: Target },
    { id: 'board', label: 'Leaderboard', icon: Trophy },
  ];

  const mobileTabs: Array<{ id: MobileTab; label: string; icon: typeof Activity }> = [
    { id: 'feed', label: 'Feed', icon: Activity },
    { id: 'predict', label: 'Predict', icon: Target },
    { id: 'board', label: 'Board', icon: Trophy },
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'ask', label: 'Ask AI', icon: Sparkles },
  ];

  return (
    <div className="min-h-screen flex flex-col">
      <Header
        matchId={DEMO_MATCH_ID}
        wsStatus={live.wsStatus}
        lastSeq={live.lastSeq}
        theme={theme}
        onToggleTheme={toggleTheme}
        user={user}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={logout}
      />

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-3 sm:px-5 pt-4 pb-24 lg:pb-8 space-y-4">
        {live.loading ? (
          <div
            className="rounded-xl border p-12 flex flex-col items-center justify-center gap-3 text-center"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <Loader2
              className="w-6 h-6 animate-spin"
              style={{ color: 'var(--brand-primary)' }}
              aria-hidden="true"
            />
            <p className="text-sm font-semibold">Connecting to Krikbuzz Live match…</p>
          </div>
        ) : live.loadError || !live.match || !live.scoreboard ? (
          <div
            className="rounded-xl border p-10 text-center space-y-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
            role="alert"
          >
            <p className="text-sm font-bold" style={{ color: 'var(--wicket-text)' }}>
              {live.loadError ?? 'Unable to load match data.'}
            </p>
            <button
              type="button"
              onClick={live.retryLoad}
              className="kb-focus h-9 px-4 rounded-lg inline-flex items-center gap-1.5 text-xs font-bold"
              style={{
                backgroundColor: 'var(--brand-primary)',
                color: 'var(--brand-contrast)',
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : (
          <>
            <Scoreboard
              match={live.match}
              scoreboard={live.scoreboard}
              balls={live.balls}
            />

            {user?.role === 'admin' && token && (
              <AdminControls
                matchId={live.match.id}
                token={token}
                onUnauthorized={handleUnauthorized}
              />
            )}

            {/* Render only the active viewport layout to avoid duplicate hidden DOM trees */}
            {isDesktop ? (
              <div className="grid grid-cols-[minmax(0,1fr)_380px] gap-5 items-start">
                <div className="space-y-3 min-w-0">
                  <nav
                    role="tablist"
                    aria-label="Match views"
                    className="inline-flex p-1 rounded-lg border"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {mainTabs.map(({ id, label, icon: Icon }) => {
                      const active = mainTab === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setMainTab(id)}
                          className="kb-focus h-9 px-3.5 rounded-md text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--brand-soft)' : 'transparent',
                            color: active ? 'var(--brand-text)' : 'var(--text-secondary)',
                          }}
                        >
                          <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </nav>

                  {mainTab === 'feed' && (
                    <BallFeed balls={live.balls} trimmed={live.totalBallsTrimmed} />
                  )}
                  {mainTab === 'predict' && (
                    <Predictions
                      matchId={live.match.id}
                      scoreboard={live.scoreboard}
                      token={token}
                      myPredictions={live.myPredictions}
                      onPredictionCreated={live.appendLocalPrediction}
                      onOpenAuth={() => setAuthModalOpen(true)}
                      onUnauthorized={handleUnauthorized}
                    />
                  )}
                  {mainTab === 'board' && (
                    <Leaderboard
                      entries={live.leaderboard}
                      currentUser={user}
                      updatedAt={live.leaderboardUpdatedAt}
                    />
                  )}
                </div>

                {/* Persistent Right Rail: Fan Chat + Ask the Match */}
                <aside
                  aria-label="Chat and Ask the Match panel"
                  className="sticky top-[72px] rounded-xl border flex flex-col overflow-hidden"
                  style={{
                    height: 'calc(100vh - 92px)',
                    minHeight: '460px',
                    maxHeight: '760px',
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div
                    role="tablist"
                    aria-label="Interactive match rail"
                    className="grid grid-cols-2 p-1.5 gap-1 border-b shrink-0"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-surface-alt)',
                    }}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={railTab === 'chat'}
                      onClick={() => setRailTab('chat')}
                      className="kb-focus h-8 rounded-md text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                      style={{
                        backgroundColor: railTab === 'chat' ? 'var(--bg-surface)' : 'transparent',
                        color: railTab === 'chat' ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Fan Chat</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={railTab === 'ask'}
                      onClick={() => setRailTab('ask')}
                      className="kb-focus h-8 rounded-md text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                      style={{
                        backgroundColor: railTab === 'ask' ? 'var(--bg-surface)' : 'transparent',
                        color: railTab === 'ask' ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Ask AI</span>
                    </button>
                  </div>

                  <div className="flex-1 min-h-0 flex flex-col">
                    {railTab === 'chat' ? (
                      <FanChat
                        matchId={live.match.id}
                        messages={live.chatMessages}
                        token={token}
                        currentUserId={user?.id ?? null}
                        onMessageCreated={live.appendLocalChatMessage}
                        onOpenAuth={() => setAuthModalOpen(true)}
                        onUnauthorized={handleUnauthorized}
                      />
                    ) : (
                      <AskMatch matchId={live.match.id} />
                    )}
                  </div>
                </aside>
              </div>
            ) : (
              <div className="space-y-3">
                {mobileTab === 'feed' && (
                  <BallFeed balls={live.balls} trimmed={live.totalBallsTrimmed} />
                )}
                {mobileTab === 'predict' && (
                  <Predictions
                    matchId={live.match.id}
                    scoreboard={live.scoreboard}
                    token={token}
                    myPredictions={live.myPredictions}
                    onPredictionCreated={live.appendLocalPrediction}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    onUnauthorized={handleUnauthorized}
                  />
                )}
                {mobileTab === 'board' && (
                  <Leaderboard
                    entries={live.leaderboard}
                    currentUser={user}
                    updatedAt={live.leaderboardUpdatedAt}
                  />
                )}
                {(mobileTab === 'chat' || mobileTab === 'ask') && (
                  <div
                    className="rounded-xl border overflow-hidden flex flex-col"
                    style={{
                      height: '52vh',
                      minHeight: '340px',
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {mobileTab === 'chat' ? (
                      <FanChat
                        matchId={live.match.id}
                        messages={live.chatMessages}
                        token={token}
                        currentUserId={user?.id ?? null}
                        onMessageCreated={live.appendLocalChatMessage}
                        onOpenAuth={() => setAuthModalOpen(true)}
                        onUnauthorized={handleUnauthorized}
                      />
                    ) : (
                      <AskMatch matchId={live.match.id} />
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>

      {/* Mobile fixed bottom navigation bar (>= 44px touch targets) */}
      <nav
        aria-label="Primary mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t grid grid-cols-5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        {mobileTabs.map(({ id, label, icon: Icon }) => {
          const active = mobileTab === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => setMobileTab(id)}
              className="kb-focus h-14 flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors"
              style={{
                color: active ? 'var(--brand-primary)' : 'var(--text-muted)',
              }}
            >
              <Icon className="w-4 h-4" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onLogin={login}
        onSignup={signup}
      />
    </div>
  );
}
