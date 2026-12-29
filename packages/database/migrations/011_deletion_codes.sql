DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT con.conname
    FROM pg_constraint con
    WHERE con.conrelid = 'verification_tokens'::regclass
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%purpose%'
  LOOP
    EXECUTE format('ALTER TABLE verification_tokens DROP CONSTRAINT %I', r.conname);
  END LOOP;
END
$$;

ALTER TABLE verification_tokens
  ADD CONSTRAINT verification_tokens_purpose_check
  CHECK (purpose IN ('email', 'phone', 'password_reset', 'deletion'));
