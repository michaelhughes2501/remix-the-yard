-- The Yard: features folded in from felonapp (an older copy that also called
-- itself The Yard). Court dates: every court appearance a member has coming
-- up, not only the one "next hearing" a legal case keeps. A court date can be
-- tied to one of the member's own legal cases or stand alone.
-- Cellies (mutual connections) and the structured sentence estimate need no
-- tables: cellies are read from connections, and estimates are not stored.
-- Every statement is safe to re-run.

CREATE TABLE IF NOT EXISTS court_dates (
  id            text PRIMARY KEY,
  user_id       text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  legal_case_id text REFERENCES legal_cases (id) ON DELETE SET NULL,
  title         text NOT NULL,
  date          text NOT NULL CHECK (date ~ '^\d{4}-\d{2}-\d{2}$'),
  time          text CHECK (time IS NULL OR time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  court_name    text NOT NULL,
  case_number   text,
  courtroom     text,
  notes         text,
  status        text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'attended', 'continued', 'cancelled', 'missed')),
  created_at    timestamptz DEFAULT now(),
  updated_at    timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS court_dates_user_date_idx ON court_dates (user_id, date);
CREATE INDEX IF NOT EXISTS court_dates_case_idx ON court_dates (legal_case_id);
