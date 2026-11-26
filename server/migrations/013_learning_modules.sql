-- Learning modules: chapter/media, pre-class, remedial work, fieldwork and exam-score imports.
-- This migration is additive; legacy attendance rows with no unambiguous session stay unlinked.

ALTER TABLE tenants ADD COLUMN timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai';
ALTER TABLE users ADD CONSTRAINT users_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE courses ADD CONSTRAINT courses_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE classes ADD CONSTRAINT classes_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE course_sessions ADD CONSTRAINT course_sessions_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE files ADD CONSTRAINT files_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE exams ADD CONSTRAINT exams_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE files ALTER COLUMN size TYPE BIGINT;
ALTER TABLE files ADD COLUMN storage_backend TEXT NOT NULL DEFAULT 'local' CHECK (storage_backend IN ('local','s3'));
ALTER TABLE files ADD COLUMN status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('pending','ready','quarantined','failed','deleted'));
ALTER TABLE files ADD COLUMN checksum_sha256 TEXT NOT NULL DEFAULT '';
ALTER TABLE files ADD COLUMN upload_expires_at TIMESTAMPTZ;
ALTER TABLE files ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE attendance ADD COLUMN course_session_id TEXT REFERENCES course_sessions(id) ON DELETE SET NULL;
ALTER TABLE attendance_records ALTER COLUMN checked_at DROP NOT NULL;
UPDATE attendance_records SET checked_at = NULL WHERE checked_at = '';
WITH one_session_per_attendance AS (
  SELECT attendance_id, MIN(course_session_id) AS course_session_id
  FROM attendance_records
  WHERE course_session_id IS NOT NULL
  GROUP BY attendance_id
  HAVING COUNT(DISTINCT course_session_id) = 1
)
UPDATE attendance a SET course_session_id = s.course_session_id
FROM one_session_per_attendance s
WHERE a.id = s.attendance_id AND a.course_session_id IS NULL;
UPDATE attendance_records ar SET course_session_id = a.course_session_id
FROM attendance a
WHERE ar.attendance_id = a.id AND ar.course_session_id IS NULL AND a.course_session_id IS NOT NULL;
CREATE UNIQUE INDEX idx_attendance_session_unique
  ON attendance(tenant_id, course_id, class_id, course_session_id)
  WHERE course_session_id IS NOT NULL;
CREATE INDEX idx_attendance_session_lookup
  ON attendance(tenant_id, course_session_id, class_id);
CREATE UNIQUE INDEX idx_attendance_group_session_unique
  ON attendance(tenant_id, course_session_id) WHERE course_session_id IS NOT NULL AND class_id IS NULL;

ALTER TABLE attendance_records ADD CONSTRAINT attendance_records_tenant_course_id_key UNIQUE (tenant_id, course_id, id);

CREATE TABLE course_chapters (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  course_id TEXT NOT NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, course_id, id),
  UNIQUE (course_id, code),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_course_chapters_order ON course_chapters(tenant_id, course_id, status, sort_order, id);

-- Backfill stable chapter IDs from already-indexed course knowledge. Conflicting display
-- labels for one code are resolved deterministically; the original passages are untouched.
INSERT INTO course_chapters(id, tenant_id, course_id, code, title, sort_order, created_by)
SELECT 'chapter-' || md5(d.tenant_id || ':' || d.course_id || ':' || p.chapter_code),
       d.tenant_id, d.course_id, p.chapter_code,
       MIN(COALESCE(NULLIF(p.chapter, ''), NULLIF(p.title, ''), p.chapter_code)),
       DENSE_RANK() OVER (PARTITION BY d.tenant_id, d.course_id ORDER BY p.chapter_code) - 1,
       MIN(c.owner_id)
FROM knowledge_passages p
JOIN knowledge_documents d ON d.id = p.document_id
JOIN courses c ON c.id = d.course_id AND c.tenant_id = d.tenant_id
WHERE d.course_id IS NOT NULL AND p.chapter_code <> ''
GROUP BY d.tenant_id, d.course_id, p.chapter_code
ON CONFLICT (course_id, code) DO NOTHING;

CREATE TABLE media_assets (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  course_id TEXT NOT NULL,
  chapter_id TEXT,
  course_session_id TEXT,
  file_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('video','fieldwork_map')),
  title TEXT NOT NULL,
  ingest_status TEXT NOT NULL DEFAULT 'uploading' CHECK (ingest_status IN ('uploading','processing','ready','failed')),
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds BETWEEN 1 AND 86400),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, file_id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, chapter_id) REFERENCES course_chapters(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, course_session_id) REFERENCES course_sessions(tenant_id, id) ON DELETE SET NULL (course_session_id),
  FOREIGN KEY (tenant_id, file_id) REFERENCES files(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_media_assets_course ON media_assets(tenant_id, course_id, ingest_status, created_at DESC, id DESC);
CREATE INDEX idx_media_assets_chapter ON media_assets(tenant_id, chapter_id, created_at DESC, id DESC);

CREATE TABLE media_publications (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  media_id TEXT NOT NULL,
  class_id TEXT NOT NULL,
  available_from TIMESTAMPTZ,
  available_until TIMESTAMPTZ,
  published_by TEXT NOT NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  unpublished_at TIMESTAMPTZ,
  CHECK (available_until IS NULL OR available_from IS NULL OR available_until > available_from),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, media_id) REFERENCES media_assets(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, class_id) REFERENCES classes(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, published_by) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX idx_media_publication_active ON media_publications(media_id, class_id) WHERE unpublished_at IS NULL;
CREATE INDEX idx_media_publication_class ON media_publications(tenant_id, class_id, available_from, available_until, media_id);

CREATE TABLE media_progress (
  tenant_id TEXT NOT NULL,
  media_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  position_seconds INTEGER NOT NULL DEFAULT 0 CHECK (position_seconds >= 0),
  max_position_seconds INTEGER NOT NULL DEFAULT 0 CHECK (max_position_seconds >= 0),
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds BETWEEN 1 AND 86400),
  watched_seconds INTEGER NOT NULL DEFAULT 0 CHECK (watched_seconds >= 0),
  status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','completed')),
  last_viewed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (media_id, user_id),
  FOREIGN KEY (tenant_id, media_id) REFERENCES media_assets(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_media_progress_user ON media_progress(tenant_id, user_id, updated_at DESC, media_id);
CREATE INDEX idx_media_progress_media_status ON media_progress(tenant_id, media_id, status, user_id);

CREATE TABLE media_progress_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  media_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  position_seconds INTEGER NOT NULL CHECK (position_seconds >= 0),
  max_position_seconds INTEGER NOT NULL CHECK (max_position_seconds >= position_seconds),
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds BETWEEN 1 AND 86400),
  watched_seconds INTEGER NOT NULL CHECK (watched_seconds BETWEEN 0 AND duration_seconds),
  status TEXT NOT NULL CHECK (status IN ('not_started','in_progress','completed')),
  recorded_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (tenant_id, media_id) REFERENCES media_assets(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_media_progress_events_asof ON media_progress_events(tenant_id, user_id, media_id, recorded_at DESC, id DESC);
INSERT INTO media_progress_events(id, tenant_id, media_id, user_id, position_seconds, max_position_seconds, duration_seconds, watched_seconds, status, recorded_at)
SELECT 'legacy-progress-' || md5(tenant_id || ':' || media_id || ':' || user_id), tenant_id, media_id, user_id,
       position_seconds, max_position_seconds, duration_seconds, watched_seconds, status, last_viewed_at
FROM media_progress WHERE last_viewed_at IS NOT NULL AND duration_seconds IS NOT NULL
ON CONFLICT (id) DO NOTHING;

CREATE TABLE preclass_tasks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  course_id TEXT NOT NULL,
  course_session_id TEXT NOT NULL,
  version_no INTEGER NOT NULL CHECK (version_no > 0),
  question_prompt TEXT NOT NULL DEFAULT '',
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft','open','closed')),
  is_current BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, course_session_id, version_no),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, course_session_id) REFERENCES course_sessions(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX idx_preclass_task_current ON preclass_tasks(tenant_id, course_session_id) WHERE is_current;
CREATE INDEX idx_preclass_tasks_due ON preclass_tasks(status, due_at, id);

CREATE TABLE preclass_hotspots (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, task_id, id),
  UNIQUE (task_id, source_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES preclass_tasks(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_preclass_hotspots_order ON preclass_hotspots(task_id, sort_order, id);

CREATE TABLE preclass_responses (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  student_user_id TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, task_id, id),
  UNIQUE (task_id, student_user_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES preclass_tasks(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, student_user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_preclass_responses_task ON preclass_responses(task_id, submitted_at, id);
CREATE INDEX idx_preclass_responses_student ON preclass_responses(tenant_id, student_user_id, updated_at DESC, id DESC);

CREATE TABLE preclass_questions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  response_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  content TEXT NOT NULL CHECK (length(trim(content)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (response_id, position),
  FOREIGN KEY (tenant_id, task_id, response_id) REFERENCES preclass_responses(tenant_id, task_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_preclass_questions_task ON preclass_questions(task_id, response_id, position);

CREATE TABLE preclass_response_hotspots (
  tenant_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  response_id TEXT NOT NULL,
  hotspot_id TEXT NOT NULL,
  rank INTEGER NOT NULL CHECK (rank > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (response_id, hotspot_id),
  UNIQUE (response_id, rank),
  FOREIGN KEY (tenant_id, task_id, response_id) REFERENCES preclass_responses(tenant_id, task_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, task_id, hotspot_id) REFERENCES preclass_hotspots(tenant_id, task_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_preclass_votes_hotspot ON preclass_response_hotspots(task_id, hotspot_id, rank);

CREATE TABLE preclass_digest_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  run_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','delivered','failed','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error_code TEXT NOT NULL DEFAULT '',
  locked_until TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, task_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES preclass_tasks(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_preclass_digest_due ON preclass_digest_jobs(status, run_at, id);

CREATE TABLE remedial_tasks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  course_id TEXT NOT NULL,
  course_session_id TEXT NOT NULL,
  attendance_record_id TEXT NOT NULL UNIQUE,
  student_user_id TEXT NOT NULL,
  due_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_progress','submitted','completed','overdue','cancelled')),
  notification_version INTEGER NOT NULL DEFAULT 1 CHECK (notification_version > 0),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, course_session_id, student_user_id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, course_session_id) REFERENCES course_sessions(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, student_user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, course_id, attendance_record_id) REFERENCES attendance_records(tenant_id, course_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_remedial_student ON remedial_tasks(tenant_id, student_user_id, status, due_at, id);
CREATE INDEX idx_remedial_session ON remedial_tasks(tenant_id, course_session_id, status, student_user_id);

CREATE TABLE remedial_task_resources (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  resource_kind TEXT NOT NULL CHECK (resource_kind IN ('knowledge','media','file','link')),
  resource_id TEXT NOT NULL,
  resource_version TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (task_id, resource_kind, resource_id, resource_version),
  FOREIGN KEY (tenant_id, task_id) REFERENCES remedial_tasks(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_remedial_resources_task ON remedial_task_resources(task_id, id);

CREATE TABLE remedial_completions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  attempt_no INTEGER NOT NULL CHECK (attempt_no > 0),
  idempotency_key TEXT NOT NULL,
  submission_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','completed','needs_revision')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  feedback TEXT NOT NULL DEFAULT '',
  UNIQUE (tenant_id, id),
  UNIQUE (task_id, attempt_no),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, task_id) REFERENCES remedial_tasks(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, reviewed_by) REFERENCES users(tenant_id, id) ON DELETE SET NULL (reviewed_by)
);
CREATE INDEX idx_remedial_completions_task ON remedial_completions(task_id, submitted_at, id);

CREATE TABLE remedial_completion_files (
  tenant_id TEXT NOT NULL,
  completion_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (completion_id, file_id),
  FOREIGN KEY (tenant_id, completion_id) REFERENCES remedial_completions(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, file_id) REFERENCES files(tenant_id, id) ON DELETE RESTRICT
);

CREATE TABLE remedial_completion_activities (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  completion_id TEXT NOT NULL,
  resource_kind TEXT NOT NULL CHECK (resource_kind IN ('knowledge','media','file','link')),
  resource_id TEXT NOT NULL,
  resource_version TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (completion_id, resource_kind, resource_id, resource_version),
  FOREIGN KEY (tenant_id, completion_id) REFERENCES remedial_completions(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_remedial_activities_completion ON remedial_completion_activities(completion_id, id);

CREATE TABLE fieldwork_routes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  course_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  current_version_no INTEGER NOT NULL DEFAULT 1 CHECK (current_version_no > 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, course_id, chapter_id) REFERENCES course_chapters(tenant_id, course_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, owner_user_id) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_fieldwork_routes_chapter ON fieldwork_routes(tenant_id, course_id, chapter_id, status, updated_at DESC, id DESC);

CREATE TABLE fieldwork_route_versions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  route_id TEXT NOT NULL,
  version_no INTEGER NOT NULL CHECK (version_no > 0),
  title TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  map_media_id TEXT,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, route_id, id),
  UNIQUE (route_id, version_no),
  FOREIGN KEY (tenant_id, route_id) REFERENCES fieldwork_routes(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, map_media_id) REFERENCES media_assets(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_fieldwork_route_versions ON fieldwork_route_versions(route_id, version_no DESC, id);

CREATE TABLE fieldwork_points (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  route_version_id TEXT NOT NULL,
  name TEXT NOT NULL,
  marker_x NUMERIC(7,6) NOT NULL CHECK (marker_x BETWEEN 0 AND 1),
  marker_y NUMERIC(7,6) NOT NULL CHECK (marker_y BETWEEN 0 AND 1),
  location_note TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL,
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, route_version_id),
  UNIQUE (route_version_id, sort_order),
  FOREIGN KEY (tenant_id, route_version_id) REFERENCES fieldwork_route_versions(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_fieldwork_points_version ON fieldwork_points(route_version_id, sort_order, id);

CREATE TABLE fieldwork_publications (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  route_version_id TEXT NOT NULL,
  class_id TEXT NOT NULL,
  available_from TIMESTAMPTZ,
  available_until TIMESTAMPTZ,
  published_by TEXT NOT NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  withdrawn_at TIMESTAMPTZ,
  CHECK (available_until IS NULL OR available_from IS NULL OR available_until > available_from),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, route_version_id) REFERENCES fieldwork_route_versions(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, class_id) REFERENCES classes(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, published_by) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX idx_fieldwork_publication_active ON fieldwork_publications(route_version_id, class_id) WHERE withdrawn_at IS NULL;
CREATE INDEX idx_fieldwork_publications_class ON fieldwork_publications(tenant_id, class_id, available_from, available_until, route_version_id);

CREATE TABLE fieldwork_selections (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  route_version_id TEXT NOT NULL,
  student_user_id TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, route_version_id, id),
  UNIQUE (route_version_id, student_user_id),
  FOREIGN KEY (tenant_id, route_version_id) REFERENCES fieldwork_route_versions(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, student_user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_fieldwork_selections_student ON fieldwork_selections(tenant_id, student_user_id, updated_at DESC, id DESC);

CREATE TABLE fieldwork_selection_points (
  tenant_id TEXT NOT NULL,
  route_version_id TEXT NOT NULL,
  selection_id TEXT NOT NULL,
  point_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (selection_id, point_id),
  FOREIGN KEY (tenant_id, route_version_id, selection_id) REFERENCES fieldwork_selections(tenant_id, route_version_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, point_id, route_version_id) REFERENCES fieldwork_points(tenant_id, id, route_version_id) ON DELETE CASCADE
);

CREATE TABLE fieldwork_submissions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  route_version_id TEXT NOT NULL,
  point_id TEXT NOT NULL,
  student_user_id TEXT NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','reviewed','needs_revision')),
  idempotency_key TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  UNIQUE (route_version_id, point_id, student_user_id),
  FOREIGN KEY (tenant_id, point_id, route_version_id) REFERENCES fieldwork_points(tenant_id, id, route_version_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, student_user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_fieldwork_submissions_point ON fieldwork_submissions(tenant_id, route_version_id, point_id, submitted_at DESC, id DESC);
CREATE INDEX idx_fieldwork_submissions_student ON fieldwork_submissions(tenant_id, student_user_id, submitted_at DESC, id DESC);

CREATE TABLE fieldwork_submission_files (
  tenant_id TEXT NOT NULL,
  submission_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (submission_id, file_id),
  FOREIGN KEY (tenant_id, submission_id) REFERENCES fieldwork_submissions(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, file_id) REFERENCES files(tenant_id, id) ON DELETE RESTRICT
);

CREATE TABLE fieldwork_reviews (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  submission_id TEXT NOT NULL,
  reviewer_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('reviewed','needs_revision')),
  feedback TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, submission_id) REFERENCES fieldwork_submissions(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, reviewer_user_id) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_fieldwork_reviews_submission ON fieldwork_reviews(submission_id, created_at DESC, id DESC);

ALTER TABLE assignments ADD COLUMN course_session_id TEXT REFERENCES course_sessions(id) ON DELETE SET NULL;
CREATE INDEX idx_assignments_session ON assignments(tenant_id, course_session_id, status, id);

ALTER TABLE exams ADD COLUMN max_score NUMERIC(9,2) NOT NULL DEFAULT 100 CHECK (max_score > 0);
ALTER TABLE exams ADD COLUMN status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','in_progress','completed','cancelled'));
ALTER TABLE exams ADD COLUMN results_published_at TIMESTAMPTZ;
ALTER TABLE exams ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE exam_roster (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  exam_id TEXT NOT NULL,
  student_user_id TEXT NOT NULL,
  class_id TEXT,
  student_no TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, exam_id, id),
  UNIQUE (tenant_id, exam_id, student_user_id),
  UNIQUE (exam_id, student_user_id),
  FOREIGN KEY (tenant_id, exam_id) REFERENCES exams(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, student_user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, class_id) REFERENCES classes(tenant_id, id) ON DELETE SET NULL (class_id)
);
CREATE INDEX idx_exam_roster_number ON exam_roster(tenant_id, exam_id, student_no, student_user_id);

CREATE TABLE exam_score_import_batches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  exam_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  file_checksum TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded','validated','confirmed','failed','cancelled')),
  matched_count INTEGER NOT NULL DEFAULT 0 CHECK (matched_count >= 0),
  unmatched_count INTEGER NOT NULL DEFAULT 0 CHECK (unmatched_count >= 0),
  duplicate_count INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_count >= 0),
  invalid_count INTEGER NOT NULL DEFAULT 0 CHECK (invalid_count >= 0),
  confirmed_by TEXT,
  confirmed_at TIMESTAMPTZ,
  error_code TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, created_by, idempotency_key),
  FOREIGN KEY (tenant_id, exam_id) REFERENCES exams(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, file_id) REFERENCES files(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, confirmed_by) REFERENCES users(tenant_id, id) ON DELETE SET NULL (confirmed_by)
);
CREATE INDEX idx_exam_import_batches_exam ON exam_score_import_batches(tenant_id, exam_id, created_at DESC, id DESC);
CREATE INDEX idx_exam_import_batches_status ON exam_score_import_batches(status, created_at, id);

CREATE TABLE exam_score_import_rows (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  row_number INTEGER NOT NULL CHECK (row_number > 0),
  student_no TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  score_status TEXT NOT NULL DEFAULT 'scored' CHECK (score_status IN ('scored','absent','exempt')),
  score NUMERIC(9,2),
  matched_student_user_id TEXT,
  errors_json TEXT NOT NULL DEFAULT '[]',
  duplicate_row BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((score_status = 'scored' AND score IS NOT NULL) OR (score_status <> 'scored' AND score IS NULL)),
  UNIQUE (tenant_id, id),
  UNIQUE (batch_id, row_number),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES exam_score_import_batches(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, matched_student_user_id) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_exam_import_rows_batch ON exam_score_import_rows(batch_id, row_number, id);
CREATE INDEX idx_exam_import_rows_match ON exam_score_import_rows(tenant_id, matched_student_user_id, batch_id);

CREATE TABLE exam_scores (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  exam_id TEXT NOT NULL,
  student_user_id TEXT NOT NULL,
  score_status TEXT NOT NULL DEFAULT 'not_entered' CHECK (score_status IN ('not_entered','scored','absent','exempt')),
  score NUMERIC(9,2),
  graded_by TEXT,
  source_batch_id TEXT,
  published_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (exam_id, student_user_id),
  FOREIGN KEY (tenant_id, exam_id) REFERENCES exams(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, exam_id, student_user_id) REFERENCES exam_roster(tenant_id, exam_id, student_user_id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, student_user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, graded_by) REFERENCES users(tenant_id, id) ON DELETE SET NULL (graded_by),
  FOREIGN KEY (tenant_id, source_batch_id) REFERENCES exam_score_import_batches(tenant_id, id) ON DELETE SET NULL (source_batch_id),
  CHECK ((score_status = 'scored' AND score IS NOT NULL) OR (score_status <> 'scored' AND score IS NULL))
);
CREATE INDEX idx_exam_scores_student ON exam_scores(tenant_id, student_user_id, exam_id);
CREATE INDEX idx_exam_scores_exam_status ON exam_scores(tenant_id, exam_id, score_status, student_user_id);

CREATE TABLE exam_score_corrections (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  exam_score_id TEXT NOT NULL,
  old_status TEXT NOT NULL,
  old_score NUMERIC(9,2),
  new_status TEXT NOT NULL,
  new_score NUMERIC(9,2),
  reason TEXT NOT NULL,
  corrected_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, exam_score_id) REFERENCES exam_scores(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, corrected_by) REFERENCES users(tenant_id, id) ON DELETE RESTRICT,
  CHECK ((new_status = 'scored' AND new_score IS NOT NULL) OR (new_status <> 'scored' AND new_score IS NULL))
);
CREATE INDEX idx_exam_score_corrections_score ON exam_score_corrections(exam_score_id, created_at, id);

ALTER TABLE notifications ADD COLUMN dedupe_key TEXT;
CREATE UNIQUE INDEX idx_notifications_dedupe ON notifications(tenant_id, user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

-- Bring legacy Q&A ownership and answer-edit history under tenant-scoped constraints.
ALTER TABLE classes ADD CONSTRAINT classes_tenant_course_id_key UNIQUE (tenant_id, course_id, id);
ALTER TABLE questions ADD CONSTRAINT questions_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE questions ADD CONSTRAINT questions_course_tenant_fk
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses(tenant_id, id) ON DELETE SET NULL (course_id);
ALTER TABLE questions ADD CONSTRAINT questions_class_course_tenant_fk
  FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes(tenant_id, course_id, id) ON DELETE SET NULL (class_id);
ALTER TABLE questions ADD CONSTRAINT questions_author_tenant_fk
  FOREIGN KEY (tenant_id, author_id) REFERENCES users(tenant_id, id) ON DELETE SET NULL (author_id);
CREATE INDEX idx_questions_tenant_course_created ON questions(tenant_id, course_id, created_at DESC, id DESC);
CREATE INDEX idx_questions_tenant_author_created ON questions(tenant_id, author_id, created_at DESC, id DESC);

ALTER TABLE answers ADD COLUMN tenant_id TEXT;
UPDATE answers a SET tenant_id = q.tenant_id FROM questions q WHERE q.id = a.question_id AND a.tenant_id IS NULL;
ALTER TABLE answers ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE answers ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE answers ADD CONSTRAINT answers_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE answers ADD CONSTRAINT answers_question_tenant_fk
  FOREIGN KEY (tenant_id, question_id) REFERENCES questions(tenant_id, id) ON DELETE CASCADE;
ALTER TABLE answers ADD CONSTRAINT answers_teacher_tenant_fk
  FOREIGN KEY (tenant_id, teacher_id) REFERENCES users(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX idx_answers_tenant_question_created ON answers(tenant_id, question_id, created_at, id);

CREATE TABLE answer_revisions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  answer_id TEXT NOT NULL,
  revision_no INTEGER NOT NULL CHECK (revision_no > 0),
  content TEXT NOT NULL,
  edited_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, answer_id, revision_no),
  FOREIGN KEY (tenant_id, answer_id) REFERENCES answers(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, edited_by) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_answer_revisions_answer ON answer_revisions(tenant_id, answer_id, revision_no DESC);
INSERT INTO answer_revisions(id, tenant_id, answer_id, revision_no, content, edited_by, created_at)
SELECT 'legacy-answer-revision-' || md5(a.tenant_id || ':' || a.id), a.tenant_id, a.id, 1, a.content, a.teacher_id,
       COALESCE(NULLIF(a.created_at, '')::timestamptz, now())
FROM answers a
ON CONFLICT (tenant_id, answer_id, revision_no) DO NOTHING;

