CREATE TABLE IF NOT EXISTS revoked_principals (
  user_id UUID PRIMARY KEY,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_revoked_principals_revoked_at ON revoked_principals(revoked_at);

CREATE OR REPLACE FUNCTION record_revoked_principal()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO revoked_principals (user_id, revoked_at)
  VALUES (OLD.id, NOW())
  ON CONFLICT (user_id) DO UPDATE
  SET revoked_at = GREATEST(revoked_principals.revoked_at, EXCLUDED.revoked_at);
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_revoked_principal ON users;

CREATE TRIGGER users_revoked_principal BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION record_revoked_principal();
