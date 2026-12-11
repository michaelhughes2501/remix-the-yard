-- Tools carried over from Google AI Connect (the older copy of The Yard):
-- daily mood check-ins, parole check-ins and test logs, public meetups and Safe Walk.
-- Every statement is safe to re-run.

CREATE TABLE IF NOT EXISTS daily_checkins (
  id               text PRIMARY KEY,
  user_id          text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  date             text NOT NULL CHECK (date ~ '^\d{4}-\d{2}-\d{2}$'),
  mood_score       integer NOT NULL CHECK (mood_score BETWEEN 1 AND 5),
  mood_label       text NOT NULL,
  emotions         jsonb NOT NULL DEFAULT '[]',
  goal_progress    integer NOT NULL DEFAULT 0 CHECK (goal_progress BETWEEN 0 AND 100),
  goals_data       jsonb NOT NULL DEFAULT '[]',
  daily_challenges text,
  daily_wins       text,
  gratitude        text,
  notes            text,
  created_at       timestamptz DEFAULT now(),
  updated_at       timestamptz DEFAULT now(),
  UNIQUE (user_id, date)
);

ALTER TABLE parole_officers ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE parole_officers ADD COLUMN IF NOT EXISTS parole_number text;
ALTER TABLE parole_officers ADD COLUMN IF NOT EXISTS supervision_level text;
ALTER TABLE parole_officers ADD COLUMN IF NOT EXISTS curfew_time text;
ALTER TABLE parole_officers ADD COLUMN IF NOT EXISTS travel_restrictions text;
ALTER TABLE parole_officers ADD COLUMN IF NOT EXISTS notes text;

CREATE TABLE IF NOT EXISTS parole_checkins (
  id           text PRIMARY KEY,
  user_id      text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  officer_id   text REFERENCES parole_officers (id) ON DELETE SET NULL,
  officer_name text,
  checkin_date text NOT NULL CHECK (checkin_date ~ '^\d{4}-\d{2}-\d{2}$'),
  checkin_time text NOT NULL DEFAULT '09:00',
  location     text NOT NULL,
  checkin_type text NOT NULL DEFAULT 'in_person' CHECK (checkin_type IN ('in_person', 'phone', 'home_visit', 'kiosk', 'court')),
  status       text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'rescheduled', 'missed')),
  notes        text,
  created_at   timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS parole_checkins_user_idx ON parole_checkins (user_id, checkin_date);

CREATE TABLE IF NOT EXISTS ua_test_logs (
  id             text PRIMARY KEY,
  user_id        text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  call_date      text NOT NULL CHECK (call_date ~ '^\d{4}-\d{2}-\d{2}$'),
  color_assigned text NOT NULL,
  was_called     integer NOT NULL DEFAULT 0 CHECK (was_called IN (0, 1)),
  test_location  text,
  testing_window text,
  status         text NOT NULL DEFAULT 'no_test_required' CHECK (status IN ('no_test_required', 'scheduled', 'completed_clean', 'prescription_verified', 'contested')),
  notes          text,
  created_at     timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ua_test_logs_user_idx ON ua_test_logs (user_id, call_date DESC);

CREATE TABLE IF NOT EXISTS yard_meetups (
  id            text PRIMARY KEY,
  creator_id    text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title         text NOT NULL,
  category      text NOT NULL DEFAULT 'coffee_fellowship' CHECK (category IN ('coffee_fellowship', 'yard_workout', 'sober_social', 'reentry_circle', 'career_mixer', 'safe_date')),
  description   text NOT NULL DEFAULT '',
  location_name text NOT NULL,
  address       text NOT NULL,
  city          text NOT NULL,
  state         text NOT NULL,
  meetup_date   text NOT NULL CHECK (meetup_date ~ '^\d{4}-\d{2}-\d{2}$'),
  meetup_time   text NOT NULL,
  max_attendees integer NOT NULL DEFAULT 15 CHECK (max_attendees BETWEEN 2 AND 100),
  safety_notes  text,
  created_at    timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS yard_meetups_date_idx ON yard_meetups (meetup_date, meetup_time);
CREATE INDEX IF NOT EXISTS yard_meetups_creator_idx ON yard_meetups (creator_id);

CREATE TABLE IF NOT EXISTS yard_meetup_rsvps (
  meetup_id  text NOT NULL REFERENCES yard_meetups (id) ON DELETE CASCADE,
  user_id    text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (meetup_id, user_id)
);
CREATE INDEX IF NOT EXISTS yard_meetup_rsvps_user_idx ON yard_meetup_rsvps (user_id);

CREATE TABLE IF NOT EXISTS safe_walk_sessions (
  id           text PRIMARY KEY,
  user_id      text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  contact_id   text REFERENCES users (id) ON DELETE SET NULL,
  contact_name text NOT NULL,
  contact_type text NOT NULL DEFAULT 'moderator' CHECK (contact_type IN ('member', 'moderator')),
  destination  text NOT NULL,
  eta_minutes  integer NOT NULL CHECK (eta_minutes BETWEEN 1 AND 720),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'arrived', 'alert', 'completed')),
  start_lat    double precision,
  start_lng    double precision,
  current_lat  double precision,
  current_lng  double precision,
  breadcrumbs  jsonb NOT NULL DEFAULT '[]',
  alert_notes  text,
  started_at   timestamptz DEFAULT now(),
  updated_at   timestamptz DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS safe_walk_user_idx ON safe_walk_sessions (user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS safe_walk_contact_idx ON safe_walk_sessions (contact_id) WHERE status IN ('active', 'alert');
