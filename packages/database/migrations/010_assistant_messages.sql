CREATE TABLE IF NOT EXISTS assistant_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(16) NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  mode VARCHAR(16) CHECK (mode IN ('ai', 'search')),
  model VARCHAR(64),
  tokens INTEGER NOT NULL DEFAULT 0,
  sources JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assistant_messages_thread
  ON assistant_messages(user_id, created_at DESC, id);
