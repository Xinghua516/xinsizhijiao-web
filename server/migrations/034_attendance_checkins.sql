CREATE TABLE attendance_checkins (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  course_id TEXT NOT NULL,
  class_id TEXT NOT NULL,
  course_session_id TEXT NOT NULL,
  code TEXT NOT NULL CHECK (code ~ '^[0-9]{6}$'),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','expired')),
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds BETWEEN 30 AND 900),
  starts_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, course_id, id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes(tenant_id, course_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, course_id, course_session_id) REFERENCES course_sessions(tenant_id, course_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON DELETE RESTRICT,
  CHECK (expires_at > starts_at)
);

CREATE UNIQUE INDEX attendance_checkins_one_open
  ON attendance_checkins(tenant_id, course_id, course_session_id, class_id)
  WHERE status = 'open';
CREATE UNIQUE INDEX attendance_checkins_open_code
  ON attendance_checkins(tenant_id, code)
  WHERE status = 'open';
CREATE INDEX attendance_checkins_teacher_lookup
  ON attendance_checkins(tenant_id, course_id, course_session_id, class_id, created_at DESC);
CREATE INDEX attendance_checkins_student_lookup
  ON attendance_checkins(tenant_id, class_id, status, expires_at);

ALTER TABLE attendance_records ADD COLUMN attendance_checkin_id TEXT;
ALTER TABLE attendance_records
  ADD CONSTRAINT attendance_records_checkin_fk
  FOREIGN KEY (tenant_id, attendance_checkin_id) REFERENCES attendance_checkins(tenant_id, id) ON DELETE SET NULL;
CREATE INDEX attendance_records_checkin
  ON attendance_records(tenant_id, attendance_checkin_id, user_id);

ALTER TABLE auth_rate_limits DROP CONSTRAINT IF EXISTS auth_rate_limits_scope_check;
ALTER TABLE auth_rate_limits ADD CONSTRAINT auth_rate_limits_scope_check
  CHECK (scope IN ('login_email','login_ip','attendance_checkin'));

DO $$
BEGIN
  EXECUTE 'DROP POLICY IF EXISTS tenant_isolation ON attendance_checkins';
  EXECUTE 'CREATE POLICY tenant_isolation ON attendance_checkins USING ('
    'current_setting(''app.bypass_rls'', true) = ''on'' OR '
    'tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')) '
    'WITH CHECK ('
    'current_setting(''app.bypass_rls'', true) = ''on'' OR '
    'tenant_id = nullif(current_setting(''app.tenant_id'', true), ''''))';
END $$;

DO $$
DECLARE
  rls_enabled boolean;
BEGIN
  SELECT COALESCE(bool_or(c.relrowsecurity), false) INTO rls_enabled
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_schema() AND c.relname = 'courses';
  IF rls_enabled THEN
    EXECUTE 'ALTER TABLE attendance_checkins ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE attendance_checkins FORCE ROW LEVEL SECURITY';
  END IF;
END $$;
