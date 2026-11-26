-- Preserve role assignments that the single-identity migration will normalize.
-- This archive is operational provenance, not a live authorization source.
CREATE TABLE account_type_migration_archive (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  prior_account_type TEXT,
  selected_account_type TEXT NOT NULL CHECK (selected_account_type IN ('student', 'teacher', 'admin')),
  prior_roles TEXT[] NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

INSERT INTO account_type_migration_archive
  (tenant_id, user_id, prior_account_type, selected_account_type, prior_roles)
SELECT u.tenant_id, u.id, u.account_type, u.account_type,
  COALESCE(array_agg(r.role ORDER BY r.role) FILTER (WHERE r.role IS NOT NULL), ARRAY[]::TEXT[])
FROM users u
LEFT JOIN user_roles r ON r.tenant_id = u.tenant_id AND r.user_id = u.id
GROUP BY u.tenant_id, u.id, u.account_type
HAVING count(r.role) <> 1 OR min(r.role) IS DISTINCT FROM min(u.account_type);

-- Keep one compatibility row exactly matching the authoritative account_type.
DELETE FROM user_roles r
USING users u
WHERE r.tenant_id = u.tenant_id AND r.user_id = u.id AND r.role <> u.account_type;

INSERT INTO user_roles(tenant_id, user_id, role)
SELECT u.tenant_id, u.id, u.account_type
FROM users u
WHERE NOT EXISTS (
  SELECT 1 FROM user_roles r
  WHERE r.tenant_id = u.tenant_id AND r.user_id = u.id AND r.role = u.account_type
);

-- Require every account writer to choose a type explicitly after historical backfill.
ALTER TABLE users ALTER COLUMN account_type DROP DEFAULT;

-- Enforce the one-account/one-type invariant in PostgreSQL, not only in API code.
CREATE UNIQUE INDEX user_roles_one_type_per_user ON user_roles(user_id);
ALTER TABLE users ADD CONSTRAINT users_tenant_id_account_type_key UNIQUE (tenant_id, id, account_type);
ALTER TABLE user_roles DROP CONSTRAINT user_roles_tenant_user_fk;
ALTER TABLE user_roles ADD CONSTRAINT user_roles_tenant_user_type_fk
  FOREIGN KEY (tenant_id, user_id, role)
  REFERENCES users(tenant_id, id, account_type) ON DELETE CASCADE;

-- Login is case-insensitive, so enforce the same uniqueness rule in storage.
CREATE UNIQUE INDEX users_tenant_lower_email_key ON users(tenant_id, lower(email));