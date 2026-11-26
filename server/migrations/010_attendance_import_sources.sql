ALTER TABLE attendance ADD COLUMN source_key TEXT NOT NULL DEFAULT '';
ALTER TABLE attendance ADD COLUMN source_session_key TEXT NOT NULL DEFAULT '';
ALTER TABLE attendance ADD COLUMN source_file TEXT NOT NULL DEFAULT '';
ALTER TABLE attendance ADD COLUMN started_at TEXT NOT NULL DEFAULT '';
ALTER TABLE attendance ADD COLUMN checksum TEXT NOT NULL DEFAULT '';

ALTER TABLE attendance_records ADD COLUMN source_file TEXT NOT NULL DEFAULT '';
ALTER TABLE attendance_records ADD COLUMN raw_status TEXT NOT NULL DEFAULT '';
ALTER TABLE attendance_records ADD COLUMN checked_at TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_source_key ON attendance(tenant_id, course_id, source_key) WHERE source_key <> '';
CREATE INDEX IF NOT EXISTS idx_attendance_source_session ON attendance(tenant_id, course_id, source_session_key, class_id);
CREATE INDEX IF NOT EXISTS idx_attendance_records_status ON attendance_records(attendance_id, status);
