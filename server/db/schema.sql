-- Krikbuzz Live PostgreSQL Schema (Idempotent)

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx
  ON users (LOWER(email));

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  team_a TEXT NOT NULL,
  team_b TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'completed')),
  max_overs INTEGER NOT NULL DEFAULT 10 CHECK (max_overs > 0),
  match_round INTEGER NOT NULL DEFAULT 1 CHECK (match_round > 0),
  current_innings INTEGER NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
  current_over INTEGER NOT NULL DEFAULT 1 CHECK (current_over > 0),
  last_seq BIGINT NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  team_a_roster JSONB NOT NULL DEFAULT '[]'::jsonb,
  team_b_roster JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS balls (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq BIGINT NOT NULL CHECK (seq > 0),
  match_round INTEGER NOT NULL CHECK (match_round > 0),
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number > 0),
  ball_in_over INTEGER NOT NULL CHECK (ball_in_over > 0),
  legal_ball_in_over INTEGER NOT NULL CHECK (legal_ball_in_over BETWEEN 0 AND 6),
  striker TEXT NOT NULL,
  non_striker TEXT NOT NULL,
  bowler TEXT NOT NULL,
  runs_bat INTEGER NOT NULL DEFAULT 0 CHECK (runs_bat >= 0),
  runs_extras INTEGER NOT NULL DEFAULT 0 CHECK (runs_extras >= 0),
  total_runs INTEGER NOT NULL DEFAULT 0 CHECK (total_runs >= 0),
  extra_type TEXT NOT NULL DEFAULT 'none' CHECK (extra_type IN ('none', 'wide', 'noball', 'bye', 'legbye')),
  is_legal BOOLEAN NOT NULL DEFAULT true,
  is_wicket BOOLEAN NOT NULL DEFAULT false,
  wicket_type TEXT,
  dismissed_batter TEXT,
  score_runs INTEGER NOT NULL DEFAULT 0 CHECK (score_runs >= 0),
  score_wickets INTEGER NOT NULL DEFAULT 0 CHECK (score_wickets BETWEEN 0 AND 10),
  score_legal_balls INTEGER NOT NULL DEFAULT 0 CHECK (score_legal_balls >= 0),
  commentary TEXT,
  commentary_source TEXT NOT NULL DEFAULT 'pending' CHECK (commentary_source IN ('pending', 'ai', 'fallback')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, seq)
);

CREATE INDEX IF NOT EXISTS balls_match_round_over_idx
  ON balls (match_id, match_round, innings, over_number);

CREATE INDEX IF NOT EXISTS balls_match_seq_idx
  ON balls (match_id, seq ASC);

CREATE TABLE IF NOT EXISTS predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  match_round INTEGER NOT NULL CHECK (match_round > 0),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number > 0),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  actual_runs INTEGER,
  actual_bucket TEXT CHECK (actual_bucket IS NULL OR actual_bucket IN ('0-5', '6-10', '11+')),
  points INTEGER CHECK (points IS NULL OR points IN (0, 3, 10)),
  scored BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  scored_at TIMESTAMPTZ,
  UNIQUE (match_id, match_round, user_id, innings, over_number)
);

CREATE INDEX IF NOT EXISTS predictions_over_scoring_idx
  ON predictions (match_id, match_round, innings, over_number, scored);

CREATE INDEX IF NOT EXISTS predictions_leaderboard_idx
  ON predictions (match_id, user_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name TEXT NOT NULL,
  text TEXT NOT NULL,
  moderation_source TEXT NOT NULL DEFAULT 'llm' CHECK (moderation_source IN ('llm', 'local_fallback')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_messages_match_created_idx
  ON chat_messages (match_id, created_at DESC);
