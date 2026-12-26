import { FormEvent, useState } from 'react';
import { Loader2, Send, ShieldAlert, Sparkles } from 'lucide-react';
import { api } from '../lib/api';
import { AskResponse } from '../types';

interface AskMatchProps {
  matchId: string;
}

interface QaItem {
  id: string;
  question: string;
  response: AskResponse;
}

const STARTER_PROMPTS = [
  'Who is the top scorer?',
  'What happened in the previous over?',
  'What is the current score and run rate?',
  'Who will win this match?',
];

export function AskMatch({ matchId }: AskMatchProps) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);

  const submitQuestion = async (raw: string) => {
    const clean = raw.trim();
    if (clean.length < 3 || asking) return;
    setAsking(true);
    setError(null);
    try {
      const response = await api.askMatch(matchId, clean);
      setHistory((prev) => [
        ...prev,
        { id: `${Date.now()}-${prev.length}`, question: clean, response },
      ]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to ask match right now.');
    } finally {
      setAsking(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const badgeMeta = (res: AskResponse): { label: string; bg: string; color: string } => {
    if (res.status === 'unsupported') {
      return {
        label: 'Refused · Unsupported',
        bg: 'var(--warning-bg)',
        color: 'var(--warning-text)',
      };
    }
    if (res.status === 'insufficient_data') {
      return {
        label: 'Insufficient Data',
        bg: 'var(--bg-surface-alt)',
        color: 'var(--text-secondary)',
      };
    }
    if (res.source === 'llm') {
      return {
        label: 'Grounded AI',
        bg: 'var(--brand-soft)',
        color: 'var(--brand-text)',
      };
    }
    return {
      label: 'Match Data',
      bg: 'var(--boundary-four-bg)',
      color: 'var(--boundary-four-text)',
    };
  };

  return (
    <section aria-label="Ask the Match AI" className="flex flex-col h-full min-h-[380px]">
      <div className="flex-1 overflow-y-auto kb-scroll p-3.5 space-y-3">
        {history.length === 0 ? (
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <p className="text-sm font-bold flex items-center gap-1.5">
                <Sparkles className="w-4 h-4" style={{ color: 'var(--brand-primary)' }} aria-hidden="true" />
                <span>Grounded Match Q&amp;A</span>
              </p>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Answers use persisted match data only. Predictions and off-match trivia are refused to avoid fabricated stats.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={asking}
                  onClick={() => void submitQuestion(prompt)}
                  className="kb-focus text-left text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border transition-colors"
                  style={{
                    backgroundColor: 'var(--bg-surface-alt)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          history.map((item) => {
            const meta = badgeMeta(item.response);
            return (
              <div key={item.id} className="space-y-1.5">
                <div
                  className="ml-6 rounded-lg px-3 py-2 text-xs sm:text-[13px] font-medium"
                  style={{
                    backgroundColor: 'var(--bg-surface-alt)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {item.question}
                </div>
                <div
                  className="mr-4 rounded-lg px-3 py-2.5 text-xs sm:text-[13px] border space-y-1.5"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
                      style={{ backgroundColor: meta.bg, color: meta.color }}
                    >
                      {item.response.status === 'unsupported' ? (
                        <ShieldAlert className="w-2.5 h-2.5" aria-hidden="true" />
                      ) : (
                        <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />
                      )}
                      {meta.label}
                    </span>
                  </div>
                  <p className="leading-relaxed">{item.response.answer}</p>
                </div>
              </div>
            );
          })
        )}

        {asking && (
          <div
            className="inline-flex items-center gap-2 text-xs font-medium px-3 py-2 rounded-lg"
            style={{ backgroundColor: 'var(--bg-surface-alt)', color: 'var(--text-secondary)' }}
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            <span>Checking stored match stats…</span>
          </div>
        )}
      </div>

      <div
        className="p-3 border-t space-y-2"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-surface)',
        }}
      >
        {error && (
          <p
            className="rounded-lg px-2.5 py-1.5 text-[11px] font-medium"
            style={{ backgroundColor: 'var(--wicket-bg)', color: 'var(--wicket-text)' }}
            role="alert"
          >
            {error}
          </p>
        )}

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <label htmlFor="ask-match-input" className="sr-only">
            Ask a question about the match
          </label>
          <input
            id="ask-match-input"
            type="text"
            value={question}
            maxLength={300}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about score, top scorer, overs…"
            disabled={asking}
            className="kb-focus flex-1 h-10 px-3 rounded-lg border text-xs sm:text-sm disabled:opacity-60"
            style={{
              backgroundColor: 'var(--bg-surface-alt)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
          <button
            type="submit"
            disabled={asking || question.trim().length < 3}
            aria-label="Ask match question"
            className="kb-focus h-10 px-3 rounded-lg font-bold text-xs inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
            style={{
              backgroundColor: 'var(--brand-primary)',
              color: 'var(--brand-contrast)',
            }}
          >
            {asking ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="w-4 h-4" aria-hidden="true" />
            )}
            <span>Ask</span>
          </button>
        </form>
      </div>
    </section>
  );
}
