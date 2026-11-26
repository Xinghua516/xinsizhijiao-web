CREATE TABLE colleges (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name),
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);

CREATE INDEX colleges_tenant_status ON colleges(tenant_id, status, name);

ALTER TABLE users ADD COLUMN college_id TEXT;
ALTER TABLE users
  ADD CONSTRAINT users_college_tenant_fk FOREIGN KEY (tenant_id, college_id)
  REFERENCES colleges(tenant_id, id) ON DELETE SET NULL (college_id);
CREATE INDEX users_tenant_college ON users(tenant_id, college_id);

INSERT INTO colleges(id, tenant_id, name, code)
SELECT 'college-' || substr(md5(u.tenant_id || ':' || btrim(u.dept)), 1, 24),
  u.tenant_id, btrim(u.dept), ''
FROM users u
WHERE btrim(u.dept) <> ''
GROUP BY u.tenant_id, btrim(u.dept)
ON CONFLICT (tenant_id, name) DO NOTHING;

UPDATE users u SET college_id = c.id
FROM colleges c
WHERE u.tenant_id = c.tenant_id AND btrim(u.dept) = c.name AND u.college_id IS NULL;

DO $$
DECLARE
  rls_enabled boolean;
BEGIN
  EXECUTE 'DROP POLICY IF EXISTS tenant_isolation ON colleges';
  EXECUTE 'CREATE POLICY tenant_isolation ON colleges USING ('
    'current_setting(''app.bypass_rls'', true) = ''on'' OR '
    'tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')) '
    'WITH CHECK ('
    'current_setting(''app.bypass_rls'', true) = ''on'' OR '
    'tenant_id = nullif(current_setting(''app.tenant_id'', true), ''''))';

  SELECT COALESCE(bool_or(c.relrowsecurity), false) INTO rls_enabled
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_schema() AND c.relname = 'courses';
  IF rls_enabled THEN
    EXECUTE 'ALTER TABLE colleges ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE colleges FORCE ROW LEVEL SECURITY';
  END IF;
END $$;
