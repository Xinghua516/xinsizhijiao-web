-- Bind each identity to one primary account type; preserve the existing user id as the account identity.
ALTER TABLE users ADD COLUMN account_type TEXT;

UPDATE users u SET account_type = CASE
  WHEN EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role = 'admin') THEN 'admin'
  WHEN EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role = 'teacher') THEN 'teacher'
  ELSE 'student'
END;

ALTER TABLE users ALTER COLUMN account_type SET DEFAULT 'student';
ALTER TABLE users ALTER COLUMN account_type SET NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_account_type_check CHECK (account_type IN ('student', 'teacher', 'admin'));
CREATE INDEX IF NOT EXISTS idx_users_tenant_type_status ON users(tenant_id, account_type, status, created_at DESC);

-- Verification codes existed only to support self-service registration, which is not allowed.
DROP TABLE IF EXISTS verification_codes;
