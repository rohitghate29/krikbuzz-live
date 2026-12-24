-- Runs on every start, so every statement must be safe to repeat.
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id           text PRIMARY KEY,
  running      boolean NOT NULL,
  next_ball_at timestamptz NOT NULL DEFAULT now(),
  last_seq     integer NOT NULL DEFAULT 0,
  -- The full scorecard: type Match in shared/cricket.ts.
  state        jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS balls (
  match_id text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  seq      integer NOT NULL,
  run_no   integer NOT NULL,
  -- Exactly what fans receive: type BallMessage in shared/messages.ts.
  message  jsonb NOT NULL,
  PRIMARY KEY (match_id, seq)
);

CREATE TABLE IF NOT EXISTS predictions (
  match_id  text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  run_no    integer NOT NULL,
  innings   integer NOT NULL,
  over      integer NOT NULL,
  user_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  bucket    text NOT NULL,
  -- Both stay null if the over is never bowled.
  over_runs integer,
  points    integer,
  -- One prediction per fan per over. run_no is here because the demo match repeats.
  PRIMARY KEY (match_id, run_no, innings, over, user_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  text       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_messages_match ON chat_messages (match_id, id);

-- Lines written by the AI for each kind of ball, with gaps for the names. See server/commentary.ts.
CREATE TABLE IF NOT EXISTS commentary_lines (
  kind text NOT NULL,
  line text NOT NULL,
  PRIMARY KEY (kind, line)
);

CREATE TABLE IF NOT EXISTS settings (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint     text PRIMARY KEY,
  match_id     text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  subscription jsonb NOT NULL,
  expires_at   timestamptz NOT NULL,
  last_sent_at timestamptz
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key      text PRIMARY KEY,
  attempts timestamptz[] NOT NULL,
  -- Whether the latest attempt was allowed.
  allowed  boolean NOT NULL
);

CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  run_no   integer NOT NULL,
  innings  integer NOT NULL,
  -- Type InningsSummary in shared/messages.ts.
  summary  jsonb NOT NULL,
  PRIMARY KEY (match_id, run_no, innings)
);
