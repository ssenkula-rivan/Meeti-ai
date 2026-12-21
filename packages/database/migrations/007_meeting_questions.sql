CREATE TABLE IF NOT EXISTS meeting_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID REFERENCES meetings(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  context TEXT,
  owner TEXT,
  answered BOOLEAN NOT NULL DEFAULT FALSE,
  answer TEXT,
  source_timestamp FLOAT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_meeting_questions_meeting
  ON meeting_questions (meeting_id, answered, created_at);

ALTER TABLE meeting_questions ADD COLUMN IF NOT EXISTS owner TEXT;
