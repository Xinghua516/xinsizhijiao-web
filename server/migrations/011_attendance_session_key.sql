ALTER TABLE attendance DROP CONSTRAINT IF EXISTS attendance_class_id_date_course_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_class_session ON attendance(tenant_id, course_id, class_id, date, source_session_key) WHERE source_session_key <> '';
