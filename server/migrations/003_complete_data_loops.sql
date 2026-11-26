ALTER TABLE users ADD COLUMN notification_preferences_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE courses ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE courses ADD COLUMN credits DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE courses ADD COLUMN start_date TEXT NOT NULL DEFAULT '';
ALTER TABLE courses ADD COLUMN total_weeks INTEGER NOT NULL DEFAULT 16;
ALTER TABLE courses ADD COLUMN review_week INTEGER NOT NULL DEFAULT 0;
ALTER TABLE courses ADD COLUMN exam_week INTEGER NOT NULL DEFAULT 0;
ALTER TABLE courses ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE classes ADD COLUMN grade TEXT NOT NULL DEFAULT '';
ALTER TABLE classes ADD COLUMN major TEXT NOT NULL DEFAULT '';
ALTER TABLE classes ADD COLUMN capacity INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reminders ADD COLUMN recipient_mode TEXT NOT NULL DEFAULT 'course_students';
ALTER TABLE reminders ADD COLUMN recipient_ids_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE submissions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE submissions ADD COLUMN review_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE submissions ADD COLUMN reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE submissions ADD COLUMN reviewed_at TEXT;
ALTER TABLE submissions ADD COLUMN published_at TEXT;
ALTER TABLE grades ADD COLUMN graded_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE grades ADD COLUMN published_at TEXT;
ALTER TABLE files ADD COLUMN entity_type TEXT NOT NULL DEFAULT '';
ALTER TABLE files ADD COLUMN entity_id TEXT NOT NULL DEFAULT '';
ALTER TABLE knowledge_documents ADD COLUMN course_id TEXT REFERENCES courses(id) ON DELETE SET NULL;
ALTER TABLE knowledge_documents ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE knowledge_documents ADD COLUMN checksum TEXT NOT NULL DEFAULT '';
ALTER TABLE ai_requests ADD COLUMN entity_id TEXT NOT NULL DEFAULT '';
ALTER TABLE ai_requests ADD COLUMN result_json TEXT NOT NULL DEFAULT '{}';

UPDATE courses SET start_date = '2026-09-07' WHERE start_date = '';
UPDATE knowledge_documents SET course_id = 'course-101' WHERE course_id IS NULL AND tenant_id = 'demo';

CREATE TABLE IF NOT EXISTS verification_codes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
);
CREATE INDEX IF NOT EXISTS idx_verification_email ON verification_codes(tenant_id, email, expires_at);

CREATE TABLE IF NOT EXISTS access_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('teacher_role','course_enrollment')),
  course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  message TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
);
CREATE INDEX IF NOT EXISTS idx_access_requests_status ON access_requests(tenant_id, status, created_at);

CREATE TABLE IF NOT EXISTS attendance_records (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  attendance_id TEXT NOT NULL REFERENCES attendance(id) ON DELETE CASCADE,
  course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
  class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
  course_session_id TEXT REFERENCES course_sessions(id) ON DELETE SET NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'unknown' CHECK(status IN ('present','absent','late','leave','unknown')),
  remark TEXT NOT NULL DEFAULT '',
  recorded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  UNIQUE(attendance_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_attendance_records_user ON attendance_records(user_id, created_at);

CREATE TABLE IF NOT EXISTS content_revisions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  content_json TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  UNIQUE(entity_type, entity_id, revision)
);
CREATE INDEX IF NOT EXISTS idx_content_revisions_entity ON content_revisions(entity_type, entity_id, revision);

CREATE TABLE IF NOT EXISTS knowledge_note_sources (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL REFERENCES knowledge_notes(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK(source_type IN ('document','passage','material','question','assignment')),
  source_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  UNIQUE(note_id, source_type, source_id)
);
CREATE INDEX IF NOT EXISTS idx_knowledge_sources_note ON knowledge_note_sources(note_id);

CREATE INDEX IF NOT EXISTS idx_courses_start ON courses(tenant_id, start_date);
CREATE INDEX IF NOT EXISTS idx_sessions_course_start ON course_sessions(course_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_exams_course_date ON exams(course_id, exam_at);
CREATE INDEX IF NOT EXISTS idx_files_entity ON files(tenant_id, entity_type, entity_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_grades_unique ON grades(tenant_id, course_id, user_id, COALESCE(assignment_id, ''));

ALTER TABLE app_meta RENAME TO app_meta_legacy;
CREATE TABLE app_meta (
  tenant_id TEXT NOT NULL DEFAULT 'default',
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  PRIMARY KEY(tenant_id, key)
);
INSERT INTO app_meta(tenant_id, key, value_json, updated_at)
SELECT 'default', key, value_json, updated_at FROM app_meta_legacy;
DROP TABLE app_meta_legacy;
