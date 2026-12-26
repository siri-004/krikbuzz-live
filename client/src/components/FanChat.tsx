import { FormEvent, useEffect, useRef, useState } from 'react';
import { AlertCircle, Clock, Loader2, Send } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { ChatMessage } from '../types';

interface FanChatProps {
  matchId: string;
  messages: ChatMessage[];
  token: string | null;
  currentUserId: string | null;
  onMessageCreated: (msg: ChatMessage) => void;
  onOpenAuth: () => void;
  onUnauthorized: () => void;
}

const MAX_CHAT_LEN = 300;

export function FanChat({
  matchId,
  messages,
  token,
  currentUserId,
  onMessageCreated,
  onOpenAuth,
  onUnauthorized,
}: FanChatProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{ kind: 'mod' | 'err'; text: string } | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = window.setTimeout(() => {
      setCooldownSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [cooldownSec]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) {
      onOpenAuth();
      return;
    }

    const trimmed = draft.trim();
    if (!trimmed || sending || cooldownSec > 0) return;

    setSending(true);
    setErrorBanner(null);
    try {
      const res = await api.postChat(matchId, trimmed, token);
      onMessageCreated(res.message);
      setDraft('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          onUnauthorized();
          return;
        }
        if (err.status === 422) {
          // Keep user draft intact so they can edit it cleanly.
          setErrorBanner({
            kind: 'mod',
            text: `Blocked by moderation (HTTP 422): ${err.message}`,
          });
          return;
        }
        if (err.status === 429) {
          const wait = err.retryAfterSec ?? 10;
          setCooldownSec(wait);
          setErrorBanner({
            kind: 'err',
            text: `Rate limit reached (max 5 messages / 10s). Try again in ${wait}s.`,
          });
          return;
        }
        setErrorBanner({ kind: 'err', text: err.message });
      } else {
        setErrorBanner({ kind: 'err', text: 'Failed to send message.' });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section aria-label="Live fan chat" className="flex flex-col h-full min-h-[380px]">
      <div className="flex-1 overflow-y-auto kb-scroll p-3.5 space-y-2.5">
        {messages.length === 0 ? (
          <div className="py-10 text-center space-y-1">
            <p className="text-sm font-semibold">No messages yet</p>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Start the conversation — chat is moderated in real time.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = currentUserId !== null && msg.userId === currentUserId;
            const timeLabel = new Date(msg.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });
            return (
              <div
                key={msg.id}
                className="rounded-lg px-3 py-2 text-xs sm:text-[13px] border"
                style={{
                  backgroundColor: isMine ? 'var(--brand-soft)' : 'var(--bg-surface-alt)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <span className="font-bold truncate" style={{ color: isMine ? 'var(--brand-text)' : 'var(--text-primary)' }}>
                    {msg.userName}
                  </span>
                  <span className="text-[10px] tabular-nums shrink-0" style={{ color: 'var(--text-muted)' }}>
                    {timeLabel}
                  </span>
                </div>
                <p className="leading-snug break-words">{msg.text}</p>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <div
        className="p-3 border-t space-y-2"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-surface)',
        }}
      >
        {cooldownSec > 0 && (
          <div
            className="rounded-lg px-2.5 py-1.5 text-[11px] font-semibold flex items-center gap-1.5 tabular-nums"
            style={{ backgroundColor: 'var(--warning-bg)', color: 'var(--warning-text)' }}
            role="alert"
          >
            <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Slow down — chat unlocks in {cooldownSec}s (5 msg / 10s limit).</span>
          </div>
        )}

        {errorBanner && cooldownSec === 0 && (
          <div
            className="rounded-lg px-2.5 py-1.5 text-[11px] font-medium flex items-start gap-1.5"
            style={{ backgroundColor: 'var(--wicket-bg)', color: 'var(--wicket-text)' }}
            role="alert"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorBanner.text}</span>
          </div>
        )}

        {token ? (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-1.5">
            <div className="flex items-center gap-2">
              <label htmlFor="fan-chat-input" className="sr-only">
                Send a fan chat message
              </label>
              <input
                id="fan-chat-input"
                type="text"
                value={draft}
                maxLength={MAX_CHAT_LEN}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Cheer the match… (moderated)"
                disabled={sending || cooldownSec > 0}
                className="kb-focus flex-1 h-10 px-3 rounded-lg border text-xs sm:text-sm disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--bg-surface-alt)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="submit"
                disabled={sending || cooldownSec > 0 || draft.trim().length === 0}
                aria-label="Send chat message"
                className="kb-focus h-10 px-3 rounded-lg font-bold text-xs inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  color: 'var(--brand-contrast)',
                }}
              >
                {sending ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="w-4 h-4" aria-hidden="true" />
                )}
                <span>{sending ? 'Checking…' : 'Send'}</span>
              </button>
            </div>
            <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
              <span>AI moderation active · max 5 msg / 10s</span>
              <span className="tabular-nums">{draft.length}/{MAX_CHAT_LEN}</span>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="kb-focus w-full h-10 rounded-lg font-bold text-xs"
            style={{
              backgroundColor: 'var(--brand-primary)',
              color: 'var(--brand-contrast)',
            }}
          >
            Sign in to join the live chat
          </button>
        )}
      </div>
    </section>
  );
}
