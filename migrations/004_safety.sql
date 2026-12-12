-- The Yard: what Google Play asks of an app where members meet and message
-- each other. Members confirm once that they are 18 or older and accept the
-- terms, they can block and report each other, and reports are kept for
-- review. Additive only: every statement is IF NOT EXISTS, safe to re-run.

-- When the member confirmed they are 18+ and accepted the terms. NULL means
-- not yet: the API answers only /api/auth/me, /api/auth/profile,
-- /api/me/agreements and /api/account until both are set.
ALTER TABLE users ADD COLUMN IF NOT EXISTS adult_confirmed_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at  timestamptz;

-- A block hides two members from each other: no kites, video calls or
-- connection requests between them, and neither shows up in the other's lists.
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  blocked_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT blocks_distinct_users CHECK (blocker_id <> blocked_id)
);
CREATE INDEX IF NOT EXISTS blocks_blocked_idx ON blocks (blocked_id);

-- Reports about members, kites, video calls and AI replies. No foreign keys
-- on purpose: a report stays reviewable after either account is deleted (the
-- reporter's id is cleared when the reporter deletes their account).
CREATE TABLE IF NOT EXISTS reports (
  id               text PRIMARY KEY,
  reporter_id      text,
  reported_user_id text,
  target_type      text NOT NULL,
  target_id        text,
  reason           text NOT NULL,
  details          text,
  status           text NOT NULL DEFAULT 'open',
  created_at       timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reports_status_created_idx ON reports (status, created_at);
CREATE INDEX IF NOT EXISTS reports_reported_user_idx ON reports (reported_user_id);
