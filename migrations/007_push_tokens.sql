-- FCM device tokens for push notifications (Dec 22, 2026). Additive only,
-- safe to re-run. A token belongs to exactly one member; signing in on the
-- same device as someone else moves the token. Deleted with the account.
CREATE TABLE IF NOT EXISTS push_tokens (
  token      text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  platform   text NOT NULL DEFAULT 'android',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_tokens_user_idx ON push_tokens (user_id);
