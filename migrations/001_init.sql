-- The Yard: Postgres schema for Neon (converted from the SQLite schema in server.ts).
-- One clean schema in place of the old startup ALTER TABLEs. Text UUID keys and
-- 0/1 integer flags stay as they were, so the API and the browser keep working.
-- SQLite never enforced these foreign keys; here a member's own rows go when
-- the member is deleted, and moderation logs keep their entry.
-- Every statement is IF NOT EXISTS, so it is safe to run again.

CREATE TABLE IF NOT EXISTS users (
  id            text PRIMARY KEY,
  username      text UNIQUE,
  email         text UNIQUE,
  password_hash text,
  facility      text,
  location      text,
  bio           text,
  avatar_url    text,
  is_mentor     integer DEFAULT 0,
  hide_location integer DEFAULT 0,
  hide_history  integer DEFAULT 0,
  is_admin      integer DEFAULT 0,
  role          text DEFAULT 'user',
  is_suspended  integer DEFAULT 0,
  -- The old SQLite table had no created_at, so the admin user list failed there.
  created_at    timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS password_resets (
  token      text PRIMARY KEY,
  user_id    text REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz
);
CREATE INDEX IF NOT EXISTS password_resets_user_idx ON password_resets (user_id);

CREATE TABLE IF NOT EXISTS sessions (
  token      text PRIMARY KEY,
  user_id    text REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS mentorships (
  id         text PRIMARY KEY,
  mentor_id  text REFERENCES users (id) ON DELETE CASCADE,
  mentee_id  text REFERENCES users (id) ON DELETE CASCADE,
  status     text DEFAULT 'pending', -- pending, active, completed, declined
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mentorships_mentor_idx ON mentorships (mentor_id);
CREATE INDEX IF NOT EXISTS mentorships_mentee_idx ON mentorships (mentee_id);

-- file_data still holds the base64 file; moving it to object storage is a separate step.
CREATE TABLE IF NOT EXISTS documents (
  id         text PRIMARY KEY,
  user_id    text REFERENCES users (id) ON DELETE CASCADE,
  title      text,
  category   text,
  file_name  text,
  file_type  text,
  file_data  text,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_user_idx ON documents (user_id);

CREATE TABLE IF NOT EXISTS jobs (
  id                 text PRIMARY KEY,
  title              text,
  company            text,
  location           text,
  description        text,
  is_felony_friendly integer DEFAULT 1,
  posted_by          text REFERENCES users (id) ON DELETE CASCADE,
  created_at         timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_posted_by_idx ON jobs (posted_by);

CREATE TABLE IF NOT EXISTS housing (
  id           text PRIMARY KEY,
  name         text,
  type         text,
  location     text,
  contact_info text,
  description  text,
  posted_by    text REFERENCES users (id) ON DELETE CASCADE,
  created_at   timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS housing_posted_by_idx ON housing (posted_by);

CREATE TABLE IF NOT EXISTS kites (
  id          text PRIMARY KEY,
  sender_id   text REFERENCES users (id) ON DELETE CASCADE,
  receiver_id text REFERENCES users (id) ON DELETE CASCADE,
  content     text,
  is_read     integer DEFAULT 0,
  read_at     timestamptz,
  "timestamp" timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kites_sender_idx ON kites (sender_id, "timestamp");
CREATE INDEX IF NOT EXISTS kites_receiver_idx ON kites (receiver_id, "timestamp");

CREATE TABLE IF NOT EXISTS parole_officers (
  id       text PRIMARY KEY,
  user_id  text REFERENCES users (id) ON DELETE CASCADE,
  name     text,
  agency   text,
  phone    text,
  district text
);
CREATE INDEX IF NOT EXISTS parole_officers_user_idx ON parole_officers (user_id);

CREATE TABLE IF NOT EXISTS threads (
  id          text PRIMARY KEY,
  author_id   text REFERENCES users (id) ON DELETE CASCADE,
  title       text,
  content     text,
  category    text,
  is_flagged  integer DEFAULT 0,
  "timestamp" timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS threads_author_idx ON threads (author_id);
CREATE INDEX IF NOT EXISTS threads_timestamp_idx ON threads ("timestamp" DESC);

CREATE TABLE IF NOT EXISTS replies (
  id          text PRIMARY KEY,
  thread_id   text REFERENCES threads (id) ON DELETE CASCADE,
  author_id   text REFERENCES users (id) ON DELETE CASCADE,
  content     text,
  is_flagged  integer DEFAULT 0,
  "timestamp" timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS replies_thread_idx ON replies (thread_id, "timestamp");

CREATE TABLE IF NOT EXISTS notifications (
  id          text PRIMARY KEY,
  user_id     text REFERENCES users (id) ON DELETE CASCADE,
  type        text,
  content     text,
  link        text,
  is_read     integer DEFAULT 0,
  "timestamp" timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, "timestamp" DESC);

CREATE TABLE IF NOT EXISTS job_applications (
  id           text PRIMARY KEY,
  user_id      text REFERENCES users (id) ON DELETE CASCADE,
  company      text,
  position     text,
  date_applied text,
  status       text DEFAULT 'applied',
  notes        text,
  created_at   timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_applications_user_idx ON job_applications (user_id);

CREATE TABLE IF NOT EXISTS legal_cases (
  id                text PRIMARY KEY,
  user_id           text REFERENCES users (id) ON DELETE CASCADE,
  case_number       text,
  court             text,
  status            text,
  next_hearing_date text,
  notes             text,
  created_at        timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS legal_cases_user_idx ON legal_cases (user_id);

CREATE TABLE IF NOT EXISTS moderation_logs (
  id           text PRIMARY KEY,
  moderator_id text REFERENCES users (id) ON DELETE SET NULL,
  action       text,
  target_type  text,
  target_id    text,
  details      text,
  "timestamp"  timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS connections (
  id           text PRIMARY KEY,
  requester_id text REFERENCES users (id) ON DELETE CASCADE,
  receiver_id  text REFERENCES users (id) ON DELETE CASCADE,
  status       text DEFAULT 'connected',
  created_at   timestamptz DEFAULT now(),
  UNIQUE (requester_id, receiver_id)
);
CREATE INDEX IF NOT EXISTS connections_receiver_idx ON connections (receiver_id);

CREATE TABLE IF NOT EXISTS case_events (
  id          text PRIMARY KEY,
  user_id     text REFERENCES users (id) ON DELETE CASCADE,
  title       text NOT NULL,
  description text,
  event_date  text,
  category    text DEFAULT 'General',
  created_at  timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS case_events_user_idx ON case_events (user_id);
