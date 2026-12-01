CREATE TABLE IF NOT EXISTS user_email_aliases (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  PRIMARY KEY (tenant_id, email),
  CHECK (email = lower(email))
);
CREATE INDEX IF NOT EXISTS idx_user_email_aliases_user ON user_email_aliases(tenant_id, user_id);

INSERT INTO user_email_aliases(tenant_id, email, user_id)
SELECT tenant_id, 'teacher@sxzj.edu.cn', id
FROM users
WHERE lower(email) = 'teacher@xszj.edu.cn'
ON CONFLICT (tenant_id, email) DO NOTHING;
