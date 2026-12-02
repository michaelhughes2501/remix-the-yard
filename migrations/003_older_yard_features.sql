-- The Yard: features carried over from the older (SQLite) app.
-- Success stories, the wellness journal, resource bookmarks and ratings,
-- mentorship surveys and reviews, shared mentorship milestones, and
-- peer-to-peer video calls (signalling by polling). Plus the profile fields
-- and flags the older app kept on shared tables.
-- Additive only: every statement is IF NOT EXISTS, so it is safe to run again.
-- Ids stay text UUIDs and flags stay 0/1 integers, as in 001_init.sql.

-- Profile fields the older app's Profile, The Yard and Wellness screens use.
ALTER TABLE users ADD COLUMN IF NOT EXISTS public_status          text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS interests              text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS looking_to_meet        integer DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS wellness_reminders     integer DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS wellness_reminder_time text DEFAULT '09:00';
ALTER TABLE users ADD COLUMN IF NOT EXISTS age                    integer;
ALTER TABLE users ADD COLUMN IF NOT EXISTS gender                 text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pronouns               text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS looking_for            text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS relationship_status    text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS incarceration_details  text;

-- Anonymous mentorship requests and the shared milestone checklist (JSON text).
ALTER TABLE mentorships ADD COLUMN IF NOT EXISTS is_anonymous    integer DEFAULT 0;
ALTER TABLE mentorships ADD COLUMN IF NOT EXISTS milestones_json text;

-- Kites sent inside an anonymous mentorship.
ALTER TABLE kites ADD COLUMN IF NOT EXISTS is_anonymous integer DEFAULT 0;

-- The vault lists each file's size; files kept in object storage have only a
-- header in file_data, so the size is stored when the file is uploaded.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS file_size bigint;

-- Success stories. user_id is null for featured stories an admin adds by hand.
CREATE TABLE IF NOT EXISTS testimonials (
  id          text PRIMARY KEY,
  user_id     text REFERENCES users (id) ON DELETE CASCADE,
  author_name text,
  title       text,
  content     text NOT NULL,
  role        text,
  category    text DEFAULT 'general',
  advice      text,
  time_served text,
  years_free  text,
  tags        text,
  avatar_url  text,
  likes_count integer DEFAULT 0,
  created_at  timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS testimonials_user_idx ON testimonials (user_id);
CREATE INDEX IF NOT EXISTS testimonials_created_idx ON testimonials (created_at DESC);

CREATE TABLE IF NOT EXISTS testimonial_comments (
  id             text PRIMARY KEY,
  testimonial_id text NOT NULL REFERENCES testimonials (id) ON DELETE CASCADE,
  user_id        text REFERENCES users (id) ON DELETE CASCADE,
  author_name    text,
  content        text NOT NULL,
  avatar_url     text,
  created_at     timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS testimonial_comments_story_idx ON testimonial_comments (testimonial_id, created_at);
CREATE INDEX IF NOT EXISTS testimonial_comments_user_idx ON testimonial_comments (user_id);

-- One like per member per story (the older app counted every click).
CREATE TABLE IF NOT EXISTS testimonial_likes (
  testimonial_id text NOT NULL REFERENCES testimonials (id) ON DELETE CASCADE,
  user_id        text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at     timestamptz DEFAULT now(),
  PRIMARY KEY (testimonial_id, user_id)
);
CREATE INDEX IF NOT EXISTS testimonial_likes_user_idx ON testimonial_likes (user_id);

-- Private wellness journal. stress_level is 1 to 5.
CREATE TABLE IF NOT EXISTS wellness_journals (
  id           text PRIMARY KEY,
  user_id      text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title        text,
  content      text,
  prompt       text,
  stress_level integer CHECK (stress_level BETWEEN 1 AND 5),
  created_at   timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wellness_journals_user_idx ON wellness_journals (user_id, created_at DESC);

-- Resources are the built-in directory entries (ids such as "mh-988"), so
-- resource_id is not a foreign key.
CREATE TABLE IF NOT EXISTS resource_bookmarks (
  id             text PRIMARY KEY,
  user_id        text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  resource_id    text NOT NULL,
  resource_type  text NOT NULL,
  resource_title text NOT NULL,
  created_at     timestamptz DEFAULT now(),
  UNIQUE (user_id, resource_id)
);

CREATE TABLE IF NOT EXISTS resource_ratings (
  id                text PRIMARY KEY,
  resource_id       text NOT NULL,
  user_id           text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  user_name         text NOT NULL,
  rating            integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  verified_reliable integer DEFAULT 1,
  review_note       text,
  created_at        timestamptz DEFAULT now(),
  updated_at        timestamptz DEFAULT now(),
  UNIQUE (resource_id, user_id)
);
CREATE INDEX IF NOT EXISTS resource_ratings_user_idx ON resource_ratings (user_id);

-- Mentorship matching questionnaire. interests and life_goals are JSON arrays as text.
CREATE TABLE IF NOT EXISTS mentorship_surveys (
  id                  text PRIMARY KEY,
  user_id             text NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  role_preference     text DEFAULT 'both',
  interests           text,
  life_goals          text,
  cadence             text DEFAULT 'weekly',
  communication_style text DEFAULT 'all',
  experience_level    text DEFAULT 'early_reentry',
  personal_statement  text,
  availability_status text DEFAULT 'actively_seeking',
  created_at          timestamptz DEFAULT now(),
  updated_at          timestamptz DEFAULT now()
);

-- highlights is a JSON array as text.
CREATE TABLE IF NOT EXISTS mentorship_reviews (
  id                  text PRIMARY KEY,
  mentor_id           text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reviewer_id         text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reviewer_name       text NOT NULL,
  rating              integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  communication_rating integer DEFAULT 5 CHECK (communication_rating BETWEEN 1 AND 5),
  reentry_helpfulness integer DEFAULT 5 CHECK (reentry_helpfulness BETWEEN 1 AND 5),
  would_recommend     integer DEFAULT 1,
  highlights          text,
  review_text         text NOT NULL,
  is_anonymous        integer DEFAULT 0,
  created_at          timestamptz DEFAULT now(),
  updated_at          timestamptz DEFAULT now(),
  UNIQUE (mentor_id, reviewer_id)
);
CREATE INDEX IF NOT EXISTS mentorship_reviews_reviewer_idx ON mentorship_reviews (reviewer_id);

-- Video calls: status is ringing, connected, completed, declined or missed.
CREATE TABLE IF NOT EXISTS video_calls (
  id          text PRIMARY KEY,
  caller_id   text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  receiver_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status      text DEFAULT 'ringing',
  created_at  timestamptz DEFAULT now(),
  updated_at  timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS video_calls_caller_idx ON video_calls (caller_id, status);
CREATE INDEX IF NOT EXISTS video_calls_receiver_idx ON video_calls (receiver_id, status);

-- WebRTC signalling messages (offer, answer, ice-candidate), read by polling.
CREATE TABLE IF NOT EXISTS video_signals (
  id          text PRIMARY KEY,
  call_id     text NOT NULL REFERENCES video_calls (id) ON DELETE CASCADE,
  sender_id   text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  receiver_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type        text NOT NULL,
  payload     text NOT NULL,
  is_read     integer DEFAULT 0,
  created_at  timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS video_signals_call_receiver_idx ON video_signals (call_id, receiver_id, is_read);
CREATE INDEX IF NOT EXISTS video_signals_sender_idx ON video_signals (sender_id);
CREATE INDEX IF NOT EXISTS video_signals_receiver_idx ON video_signals (receiver_id);
