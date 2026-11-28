DROP POLICY IF EXISTS tenant_isolation ON course_review_plans;
CREATE POLICY tenant_isolation ON course_review_plans
  USING (
    current_setting('app.bypass_rls', true) = 'on' OR
    tenant_id = nullif(current_setting('app.tenant_id', true), '')
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'on' OR
    tenant_id = nullif(current_setting('app.tenant_id', true), '')
  );
