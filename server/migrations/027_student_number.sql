-- Promote the student number to a canonical account field. Membership columns
-- remain denormalized mirrors for existing roster/attendance queries.
-- Refuse ambiguous legacy data before changing any schema or choosing a value.
DO $student_number$
DECLARE
  conflict record;
BEGIN
  FOR conflict IN
    SELECT cm.tenant_id, btrim(cm.student_no) AS student_no
    FROM class_members cm
    WHERE btrim(cm.student_no) <> ''
    GROUP BY cm.tenant_id, btrim(cm.student_no)
    HAVING count(DISTINCT cm.user_id) > 1
    ORDER BY cm.tenant_id, btrim(cm.student_no)
  LOOP
    RAISE EXCEPTION '027_student_number: duplicate non-empty student_no "%" in tenant "%"',
      conflict.student_no, conflict.tenant_id;
  END LOOP;
END
$student_number$;

ALTER TABLE users ADD COLUMN IF NOT EXISTS student_no TEXT NOT NULL DEFAULT '';
ALTER TABLE course_members ADD COLUMN IF NOT EXISTS student_no TEXT NOT NULL DEFAULT '';

-- A user may belong to several classes. After the cross-user duplicate check,
-- the lexical minimum is a deterministic non-empty choice for that user.
UPDATE users u
SET student_no = selected.student_no
FROM (
  SELECT DISTINCT ON (cm.tenant_id, cm.user_id)
    cm.tenant_id, cm.user_id, btrim(cm.student_no) AS student_no
  FROM class_members cm
  WHERE btrim(cm.student_no) <> ''
  ORDER BY cm.tenant_id, cm.user_id, btrim(cm.student_no), cm.class_id
) selected
WHERE u.tenant_id = selected.tenant_id AND u.id = selected.user_id;

UPDATE class_members cm
SET student_no = u.student_no
FROM users u
WHERE u.tenant_id = cm.tenant_id AND u.id = cm.user_id;

UPDATE course_members cm
SET student_no = u.student_no
FROM users u
WHERE u.tenant_id = cm.tenant_id AND u.id = cm.user_id AND cm.role = 'student';

CREATE UNIQUE INDEX users_tenant_student_no_unique
  ON users(tenant_id, student_no)
  WHERE student_no <> '';
