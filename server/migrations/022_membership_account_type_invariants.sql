-- Existing contradictions must be resolved from a reviewed snapshot before cutover.
-- Validated constraints leave legacy data intact and abort the migration on contradictions.
ALTER TABLE course_members
  ADD COLUMN member_account_type TEXT GENERATED ALWAYS AS
    (CASE role WHEN 'student' THEN 'student' ELSE 'teacher' END) STORED,
  ADD CONSTRAINT course_members_tenant_user_type_fk
    FOREIGN KEY (tenant_id, user_id, member_account_type)
    REFERENCES users(tenant_id, id, account_type) ON DELETE CASCADE;

ALTER TABLE class_members
  ADD COLUMN student_account_type TEXT GENERATED ALWAYS AS ('student'::TEXT) STORED,
  ADD CONSTRAINT class_members_tenant_student_type_fk
    FOREIGN KEY (tenant_id, user_id, student_account_type)
    REFERENCES users(tenant_id, id, account_type) ON DELETE CASCADE;

ALTER TABLE exam_roster
  ADD COLUMN student_account_type TEXT GENERATED ALWAYS AS ('student'::TEXT) STORED,
  ADD CONSTRAINT exam_roster_tenant_student_type_fk
    FOREIGN KEY (tenant_id, student_user_id, student_account_type)
    REFERENCES users(tenant_id, id, account_type) ON DELETE CASCADE;
-- Specialized student records must reference an account whose identity is still student.
ALTER TABLE preclass_responses
  ADD COLUMN student_account_type TEXT GENERATED ALWAYS AS ('student'::TEXT) STORED,
  ADD CONSTRAINT preclass_responses_tenant_student_type_fk
    FOREIGN KEY (tenant_id, student_user_id, student_account_type)
    REFERENCES users(tenant_id, id, account_type) ON DELETE CASCADE;

ALTER TABLE remedial_tasks
  ADD COLUMN student_account_type TEXT GENERATED ALWAYS AS ('student'::TEXT) STORED,
  ADD CONSTRAINT remedial_tasks_tenant_student_type_fk
    FOREIGN KEY (tenant_id, student_user_id, student_account_type)
    REFERENCES users(tenant_id, id, account_type) ON DELETE CASCADE;

ALTER TABLE fieldwork_selections
  ADD COLUMN student_account_type TEXT GENERATED ALWAYS AS ('student'::TEXT) STORED,
  ADD CONSTRAINT fieldwork_selections_tenant_student_type_fk
    FOREIGN KEY (tenant_id, student_user_id, student_account_type)
    REFERENCES users(tenant_id, id, account_type) ON DELETE CASCADE;

ALTER TABLE fieldwork_submissions
  ADD COLUMN student_account_type TEXT GENERATED ALWAYS AS ('student'::TEXT) STORED,
  ADD CONSTRAINT fieldwork_submissions_tenant_student_type_fk
    FOREIGN KEY (tenant_id, student_user_id, student_account_type)
    REFERENCES users(tenant_id, id, account_type) ON DELETE CASCADE;

ALTER TABLE attendance_records
  ADD COLUMN student_account_type TEXT GENERATED ALWAYS AS ('student'::TEXT) STORED,
  ADD CONSTRAINT attendance_records_tenant_student_type_fk
    FOREIGN KEY (tenant_id, user_id, student_account_type)
    REFERENCES users(tenant_id, id, account_type) ON DELETE CASCADE;

ALTER TABLE submissions
  ADD COLUMN student_account_type TEXT GENERATED ALWAYS AS ('student'::TEXT) STORED,
  ADD CONSTRAINT submissions_tenant_student_type_fk
    FOREIGN KEY (tenant_id, user_id, student_account_type)
    REFERENCES users(tenant_id, id, account_type) ON DELETE CASCADE;

ALTER TABLE grades
  ADD COLUMN student_account_type TEXT GENERATED ALWAYS AS ('student'::TEXT) STORED,
  ADD CONSTRAINT grades_tenant_student_type_fk
    FOREIGN KEY (tenant_id, user_id, student_account_type)
    REFERENCES users(tenant_id, id, account_type) ON DELETE CASCADE;
