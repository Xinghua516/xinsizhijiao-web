-- Optional database tenant isolation. Policies are installed for every tenant-scoped
-- business table but RLS stays disabled until scripts/rls.mjs is run with explicit
-- confirmation. Authentication, session and migration tables intentionally remain
-- outside this policy set because they run before a user context exists.
DO $$
DECLARE
  scoped_table text;
BEGIN
  FOR scoped_table IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN information_schema.columns col
      ON col.table_schema = n.nspname AND col.table_name = c.relname AND col.column_name = 'tenant_id'
    WHERE n.nspname = current_schema() AND c.relkind = 'r'
      AND c.relname NOT IN ('users', 'sessions', 'password_reset_tokens', 'auth_rate_limits')
    ORDER BY c.relname
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', scoped_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING ('
      'current_setting(''app.bypass_rls'', true) = ''on'' OR '
      'tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')) '
      'WITH CHECK ('
      'current_setting(''app.bypass_rls'', true) = ''on'' OR '
      'tenant_id = nullif(current_setting(''app.tenant_id'', true), ''''))',
      scoped_table
    );
  END LOOP;
END $$;
