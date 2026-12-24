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
