-- Make the course boundary an invariant on class/group/session-scoped aggregates.
-- Only new columns are backfilled. Any invalid legacy relationship aborts the migration.
ALTER TABLE teaching_groups ADD CONSTRAINT groups_tenant_course_id_key UNIQUE (tenant_id, course_id, id);
ALTER TABLE course_sessions ADD CONSTRAINT sessions_tenant_course_id_key UNIQUE (tenant_id, course_id, id);
ALTER TABLE attendance ADD CONSTRAINT attendance_tenant_course_id_key UNIQUE (tenant_id, course_id, id);
ALTER TABLE media_assets ADD CONSTRAINT media_tenant_course_id_key UNIQUE (tenant_id, course_id, id);
ALTER TABLE fieldwork_routes ADD CONSTRAINT fieldwork_routes_tenant_course_id_key UNIQUE (tenant_id, course_id, id);
ALTER TABLE exam_score_import_batches ADD CONSTRAINT exam_batches_tenant_exam_id_key UNIQUE (tenant_id, exam_id, id);

ALTER TABLE course_members ADD CONSTRAINT course_members_tenant_course_user_key UNIQUE (tenant_id, course_id, user_id);
ALTER TABLE class_members ADD COLUMN course_id TEXT;
UPDATE class_members child SET course_id = parent.course_id FROM classes parent
  WHERE parent.tenant_id = child.tenant_id AND parent.id = child.class_id;
INSERT INTO course_members(tenant_id, course_id, user_id, role)
  SELECT DISTINCT cm.tenant_id, cm.course_id, cm.user_id, 'student'
  FROM class_members cm WHERE NOT EXISTS (
    SELECT 1 FROM course_members membership WHERE membership.tenant_id = cm.tenant_id
      AND membership.course_id = cm.course_id AND membership.user_id = cm.user_id
  );
ALTER TABLE class_members ALTER COLUMN course_id SET NOT NULL;
ALTER TABLE class_members
  ADD CONSTRAINT class_members_tenant_course_class_fk FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes(tenant_id, course_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT class_members_tenant_course_member_fk FOREIGN KEY (tenant_id, course_id, user_id) REFERENCES course_members(tenant_id, course_id, user_id) ON DELETE CASCADE;

ALTER TABLE teaching_group_classes ADD COLUMN course_id TEXT;
UPDATE teaching_group_classes child SET course_id = parent.course_id
  FROM teaching_groups parent WHERE parent.tenant_id = child.tenant_id AND parent.id = child.group_id;
ALTER TABLE teaching_group_classes ALTER COLUMN course_id SET NOT NULL;
ALTER TABLE teaching_group_classes
  ADD CONSTRAINT group_classes_group_course_fk FOREIGN KEY (tenant_id, course_id, group_id) REFERENCES teaching_groups(tenant_id, course_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT group_classes_class_course_fk FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes(tenant_id, course_id, id) ON DELETE CASCADE;

ALTER TABLE course_sessions
  ADD CONSTRAINT sessions_group_course_fk FOREIGN KEY (tenant_id, course_id, group_id) REFERENCES teaching_groups(tenant_id, course_id, id) ON DELETE SET NULL (group_id),
  ADD CONSTRAINT sessions_class_course_fk FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes(tenant_id, course_id, id) ON DELETE SET NULL (class_id);
ALTER TABLE exams
  ADD CONSTRAINT exams_group_course_fk FOREIGN KEY (tenant_id, course_id, group_id) REFERENCES teaching_groups(tenant_id, course_id, id) ON DELETE SET NULL (group_id),
  ADD CONSTRAINT exams_class_course_fk FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes(tenant_id, course_id, id) ON DELETE SET NULL (class_id);
ALTER TABLE questions ADD CONSTRAINT questions_class_course_fk FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes(tenant_id, course_id, id) ON DELETE SET NULL (class_id);
ALTER TABLE assignments
  ADD CONSTRAINT assignments_class_course_fk FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes(tenant_id, course_id, id) ON DELETE SET NULL (class_id),
  ADD CONSTRAINT assignments_session_course_fk FOREIGN KEY (tenant_id, course_id, course_session_id) REFERENCES course_sessions(tenant_id, course_id, id) ON DELETE SET NULL (course_session_id);
ALTER TABLE attendance
  ADD CONSTRAINT attendance_class_course_fk FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes(tenant_id, course_id, id) ON DELETE SET NULL (class_id),
  ADD CONSTRAINT attendance_session_course_fk FOREIGN KEY (tenant_id, course_id, course_session_id) REFERENCES course_sessions(tenant_id, course_id, id) ON DELETE SET NULL (course_session_id);
ALTER TABLE attendance_records
  ADD CONSTRAINT attendance_records_aggregate_course_fk FOREIGN KEY (tenant_id, course_id, attendance_id) REFERENCES attendance(tenant_id, course_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT attendance_records_class_course_fk FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes(tenant_id, course_id, id) ON DELETE SET NULL (class_id),
  ADD CONSTRAINT attendance_records_session_course_fk FOREIGN KEY (tenant_id, course_id, course_session_id) REFERENCES course_sessions(tenant_id, course_id, id) ON DELETE SET NULL (course_session_id);
ALTER TABLE media_assets
  ADD CONSTRAINT media_chapter_course_fk FOREIGN KEY (tenant_id, course_id, chapter_id) REFERENCES course_chapters(tenant_id, course_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT media_session_course_fk FOREIGN KEY (tenant_id, course_id, course_session_id) REFERENCES course_sessions(tenant_id, course_id, id) ON DELETE SET NULL (course_session_id);
ALTER TABLE preclass_tasks ADD CONSTRAINT preclass_session_course_fk FOREIGN KEY (tenant_id, course_id, course_session_id) REFERENCES course_sessions(tenant_id, course_id, id) ON DELETE CASCADE;
ALTER TABLE remedial_tasks ADD CONSTRAINT remedial_session_course_fk FOREIGN KEY (tenant_id, course_id, course_session_id) REFERENCES course_sessions(tenant_id, course_id, id) ON DELETE RESTRICT;
ALTER TABLE exam_scores ADD CONSTRAINT exam_scores_batch_exam_fk FOREIGN KEY (tenant_id, exam_id, source_batch_id) REFERENCES exam_score_import_batches(tenant_id, exam_id, id) ON DELETE SET NULL (source_batch_id);

ALTER TABLE media_publications ADD COLUMN course_id TEXT;
UPDATE media_publications child SET course_id = parent.course_id
  FROM media_assets parent WHERE parent.tenant_id = child.tenant_id AND parent.id = child.media_id;
ALTER TABLE media_publications ALTER COLUMN course_id SET NOT NULL;
ALTER TABLE media_publications
  ADD CONSTRAINT media_publication_media_course_fk FOREIGN KEY (tenant_id, course_id, media_id) REFERENCES media_assets(tenant_id, course_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT media_publication_class_course_fk FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes(tenant_id, course_id, id) ON DELETE CASCADE;

ALTER TABLE fieldwork_route_versions ADD COLUMN course_id TEXT;
UPDATE fieldwork_route_versions child SET course_id = parent.course_id
  FROM fieldwork_routes parent WHERE parent.tenant_id = child.tenant_id AND parent.id = child.route_id;
ALTER TABLE fieldwork_route_versions ALTER COLUMN course_id SET NOT NULL;
ALTER TABLE fieldwork_route_versions
  ADD CONSTRAINT fieldwork_versions_tenant_course_id_key UNIQUE (tenant_id, course_id, id),
  ADD CONSTRAINT fieldwork_version_route_course_fk FOREIGN KEY (tenant_id, course_id, route_id) REFERENCES fieldwork_routes(tenant_id, course_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT fieldwork_version_map_course_fk FOREIGN KEY (tenant_id, course_id, map_media_id) REFERENCES media_assets(tenant_id, course_id, id) ON DELETE RESTRICT;

ALTER TABLE fieldwork_publications ADD COLUMN course_id TEXT;
UPDATE fieldwork_publications child SET course_id = parent.course_id
  FROM fieldwork_route_versions parent WHERE parent.tenant_id = child.tenant_id AND parent.id = child.route_version_id;
ALTER TABLE fieldwork_publications ALTER COLUMN course_id SET NOT NULL;
ALTER TABLE fieldwork_publications
  ADD CONSTRAINT fieldwork_publication_version_course_fk FOREIGN KEY (tenant_id, course_id, route_version_id) REFERENCES fieldwork_route_versions(tenant_id, course_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT fieldwork_publication_class_course_fk FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes(tenant_id, course_id, id) ON DELETE CASCADE;

-- Typed database references without changing the existing (source_type, source_id) API.
-- Legacy source deletion is restricted, not silently cascaded. Defer checks to allow
-- replacement of managed passages with their stable IDs inside one transaction.
ALTER TABLE knowledge_note_sources
  ADD COLUMN source_document_id TEXT GENERATED ALWAYS AS (CASE WHEN source_type = 'document' THEN source_id END) STORED,
  ADD COLUMN source_passage_id TEXT GENERATED ALWAYS AS (CASE WHEN source_type = 'passage' THEN source_id END) STORED,
  ADD COLUMN source_material_id TEXT GENERATED ALWAYS AS (CASE WHEN source_type = 'material' THEN source_id END) STORED,
  ADD COLUMN source_question_id TEXT GENERATED ALWAYS AS (CASE WHEN source_type = 'question' THEN source_id END) STORED,
  ADD COLUMN source_assignment_id TEXT GENERATED ALWAYS AS (CASE WHEN source_type = 'assignment' THEN source_id END) STORED;
ALTER TABLE knowledge_note_sources
  ADD CONSTRAINT note_sources_document_fk FOREIGN KEY (tenant_id, source_document_id) REFERENCES knowledge_documents(tenant_id, id) DEFERRABLE INITIALLY IMMEDIATE,
  ADD CONSTRAINT note_sources_passage_fk FOREIGN KEY (tenant_id, source_passage_id) REFERENCES knowledge_passages(tenant_id, id) DEFERRABLE INITIALLY IMMEDIATE,
  ADD CONSTRAINT note_sources_material_fk FOREIGN KEY (tenant_id, source_material_id) REFERENCES materials(tenant_id, id) DEFERRABLE INITIALLY IMMEDIATE,
  ADD CONSTRAINT note_sources_question_fk FOREIGN KEY (tenant_id, source_question_id) REFERENCES questions(tenant_id, id) DEFERRABLE INITIALLY IMMEDIATE,
  ADD CONSTRAINT note_sources_assignment_fk FOREIGN KEY (tenant_id, source_assignment_id) REFERENCES assignments(tenant_id, id) DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX idx_note_sources_document_ref ON knowledge_note_sources(tenant_id, source_document_id) WHERE source_document_id IS NOT NULL;
CREATE INDEX idx_note_sources_passage_ref ON knowledge_note_sources(tenant_id, source_passage_id) WHERE source_passage_id IS NOT NULL;
CREATE INDEX idx_note_sources_material_ref ON knowledge_note_sources(tenant_id, source_material_id) WHERE source_material_id IS NOT NULL;
CREATE INDEX idx_note_sources_question_ref ON knowledge_note_sources(tenant_id, source_question_id) WHERE source_question_id IS NOT NULL;
CREATE INDEX idx_note_sources_assignment_ref ON knowledge_note_sources(tenant_id, source_assignment_id) WHERE source_assignment_id IS NOT NULL;
