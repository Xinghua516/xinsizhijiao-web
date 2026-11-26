import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { config } from '../server/config.mjs';

// Every migration and fixture runs in disposable schemas on the configured
// PostgreSQL server. The application's main schema is never migrated or seeded.
const schema = 'xszj_student_number_test_' + randomUUID().replaceAll('-', '');
const duplicateSchema = 'xszj_student_number_duplicate_' + randomUUID().replaceAll('-', '');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xszj-student-number-'));
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA "${schema}"`);
await setup.query(`CREATE SCHEMA "${duplicateSchema}"`);

config.dbSchema = schema;
config.nodeEnv = 'test';
config.aiProvider = 'demo';
config.sessionSecret = 'student-number-test-secret';
config.uploadDir = path.join(tempDir, 'uploads');
config.objectStorageDriver = 'local';
process.env.NODE_ENV = 'test';
process.env.AI_PROVIDER = 'demo';
process.env.SESSION_SECRET = 'student-number-test-secret';
process.env.OBJECT_STORAGE_DRIVER = 'local';
fs.mkdirSync(config.uploadDir, { recursive: true });

const { closeDb, all, get, run } = await import('../server/db.mjs');
const { activateStudentAccount, publicUser, requestCourseEnrollment, reviewAccessRequest } = await import('../server/auth.mjs');
const { adminCreateUser, adminUpdateUser, adminUsers, createStudentActivation } = await import('../server/services/admin.mjs');
const { confirmScoreImport, createScoreImportBatch, listExamResults } = await import('../server/services/exam-scores.mjs');

const tenantId = 'student-number-tenant';
const courseId = 'student-number-course';
const classA = 'student-number-class-a';
const classB = 'student-number-class-b';
const groupId = 'student-number-group';
const migrationSql = fs.readFileSync(new URL('../server/migrations/027_student_number.sql', import.meta.url), 'utf8');
const notificationMigrationSql = fs.readFileSync(new URL('../server/migrations/031_notification_stream.sql', import.meta.url), 'utf8');
const collegeMigrationSql = fs.readFileSync(new URL('../server/migrations/035_colleges.sql', import.meta.url), 'utf8');
const legacyMigrations = fs.readdirSync(new URL('../server/migrations/', import.meta.url))
  .filter((file) => file.endsWith('.sql') && Number(file.split('_')[0]) <= 26)
  .sort();
let admin;
let teacher;
let issuedStudent;

async function applyLegacyMigrations(targetSchema) {
  await setup.query('BEGIN');
  try {
    await setup.query(`SET LOCAL search_path TO "${targetSchema}", public`);
    for (const file of legacyMigrations) {
      await setup.query(fs.readFileSync(new URL(`../server/migrations/${file}`, import.meta.url), 'utf8'));
    }
    await setup.query(notificationMigrationSql);
    await setup.query(collegeMigrationSql);
    await setup.query('COMMIT');
  } catch (error) {
    await setup.query('ROLLBACK');
    throw error;
  }
}

async function seedMainLegacyData() {
  await run(`INSERT INTO tenants(id, name, slug) VALUES (?, '学号回归租户', 'student-number-regression')`, tenantId);
  const users = [
    ['student-number-admin', 'admin@student-number.test', '管理员', 'unused', 'admin'],
    ['student-number-teacher', 'teacher@student-number.test', '教师', 'unused', 'teacher'],
    ['student-number-legacy-a', 'legacy-a@student-number.test', '多班学生甲', null, 'student'],
    ['student-number-legacy-b', 'legacy-b@student-number.test', '学生乙', null, 'student'],
    ['student-number-legacy-blank', 'legacy-blank@student-number.test', '空学号学生', null, 'student'],
    ['student-number-unenrolled-blank', 'unenrolled-blank@student-number.test', '未入班空学号学生', null, 'student'],
  ];
  for (const [id, email, name, passwordHash, accountType] of users) {
    await run(`INSERT INTO users(id, tenant_id, email, name, password_hash, account_type)
      VALUES (?, ?, ?, ?, ?, ?)`, id, tenantId, email, name, passwordHash, accountType);
    await run('INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, ?)', tenantId, id, accountType);
  }
  await run(`INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, '学号回归课程')`,
    courseId, tenantId, 'student-number-teacher');
  for (const [id, code] of [[classA, 'SN-A'], [classB, 'SN-B']]) {
    await run(`INSERT INTO classes(id, tenant_id, course_id, name, code) VALUES (?, ?, ?, ?, ?)`,
      id, tenantId, courseId, code, code);
  }
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role)
    VALUES (?, ?, 'student-number-teacher', 'teacher')`, tenantId, courseId);
  for (const userId of ['student-number-legacy-a', 'student-number-legacy-b', 'student-number-legacy-blank']) {
    await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES (?, ?, ?, 'student')`,
      tenantId, courseId, userId);
  }
  const memberships = [
    [classA, 'student-number-legacy-a', ' 20260003 '],
    [classB, 'student-number-legacy-a', '20260001'],
    [classA, 'student-number-legacy-b', '20260002'],
    [classB, 'student-number-legacy-blank', ''],
  ];
  for (const [classId, userId, studentNo] of memberships) {
    await run(`INSERT INTO class_members(tenant_id, class_id, course_id, user_id, student_no)
      VALUES (?, ?, ?, ?, ?)`, tenantId, classId, courseId, userId, studentNo);
  }
  await run(`INSERT INTO teaching_groups(id, tenant_id, course_id, name) VALUES (?, ?, ?, '学号回归教学组')`,
    groupId, tenantId, courseId);
  for (const classId of [classA, classB]) {
    await run(`INSERT INTO teaching_group_classes(tenant_id, course_id, group_id, class_id) VALUES (?, ?, ?, ?)`,
      tenantId, courseId, groupId, classId);
  }

  admin = await publicUser(await get('SELECT * FROM users WHERE id = ?', 'student-number-admin'));
  teacher = await publicUser(await get('SELECT * FROM users WHERE id = ?', 'student-number-teacher'));
}

async function seedPostMigrationRosterData() {
  // These rows are created after backfill to exercise COALESCE fallback and the
  // full-course rule that only class membership contributes roster students.
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type, student_no)
    VALUES ('student-number-fallback', ?, 'fallback@student-number.test', '回退学号学生', 'student', '2026-FALLBACK')`, tenantId);
  await run(`INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, 'student-number-fallback', 'student')`, tenantId);
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role, student_no)
    VALUES (?, ?, 'student-number-fallback', 'student', 'WRONG-COURSE-NUMBER')`, tenantId, courseId);
  await run(`INSERT INTO class_members(tenant_id, class_id, course_id, user_id, student_no)
    VALUES (?, ?, ?, 'student-number-fallback', '')`, tenantId, classA, courseId);
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type, student_no)
    VALUES ('student-number-course-only', ?, 'course-only@student-number.test', '仅课程成员学生', 'student', '2026-COURSE-ONLY')`, tenantId);
  await run(`INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, 'student-number-course-only', 'student')`, tenantId);
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role, student_no)
    VALUES (?, ?, 'student-number-course-only', 'student', '2026-COURSE-ONLY')`, tenantId, courseId);
}

async function seedDuplicateLegacyData() {
  const duplicateTenant = 'student-number-duplicate-tenant';
  await setup.query(`SET search_path TO "${duplicateSchema}", public`);
  await setup.query(`INSERT INTO tenants(id, name, slug) VALUES ('${duplicateTenant}', '重复学号租户', 'student-number-duplicate')`);
  for (const suffix of ['a', 'b']) {
    const userId = `student-number-duplicate-${suffix}`;
    await setup.query(`INSERT INTO users(id, tenant_id, email, name, account_type)
      VALUES ('${userId}', '${duplicateTenant}', 'duplicate-${suffix}@student-number.test', '重复学生${suffix}', 'student')`);
    await setup.query(`INSERT INTO user_roles(tenant_id, user_id, role) VALUES ('${duplicateTenant}', '${userId}', 'student')`);
  }
  await setup.query(`INSERT INTO courses(id, tenant_id, owner_id, name)
    VALUES ('student-number-duplicate-course', '${duplicateTenant}', 'student-number-duplicate-a', '重复学号课程')`);
  await setup.query(`INSERT INTO classes(id, tenant_id, course_id, name, code)
    VALUES ('student-number-duplicate-class', '${duplicateTenant}', 'student-number-duplicate-course', '重复班', 'SN-DUP')`);
  for (const suffix of ['a', 'b']) {
    const userId = `student-number-duplicate-${suffix}`;
    await setup.query(`INSERT INTO course_members(tenant_id, course_id, user_id, role)
      VALUES ('${duplicateTenant}', 'student-number-duplicate-course', '${userId}', 'student')`);
    await setup.query(`INSERT INTO class_members(tenant_id, class_id, course_id, user_id, student_no)
      VALUES ('${duplicateTenant}', 'student-number-duplicate-class', 'student-number-duplicate-course', '${userId}', 'DUP-001')`);
  }
}

before(async () => {
  await applyLegacyMigrations(schema);
  await applyLegacyMigrations(duplicateSchema);
  await seedMainLegacyData();
  await seedDuplicateLegacyData();
  await setup.query('BEGIN');
  try {
    await setup.query(`SET LOCAL search_path TO "${schema}", public`);
    await setup.query(migrationSql);
    await setup.query('COMMIT');
  } catch (error) {
    await setup.query('ROLLBACK');
    throw error;
  }
  await seedPostMigrationRosterData();
});

test.after(async () => {
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await setup.query(`DROP SCHEMA IF EXISTS "${duplicateSchema}" CASCADE`);
  await setup.end();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function createExam(id, { classId = null, groupId: examGroupId = null, courseId: examCourseId = courseId } = {}) {
  await run(`INSERT INTO exams(id, tenant_id, course_id, class_id, group_id, label)
    VALUES (?, ?, ?, ?, ?, ?)`, id, tenantId, examCourseId, classId, examGroupId, id);
  return id;
}

async function createScoreFile(name, content) {
  const id = randomUUID();
  const storageKey = `${tenantId}/scores/${id}.csv`;
  const absolute = path.join(config.uploadDir, ...storageKey.split('/'));
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
  await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key)
    VALUES (?, ?, ?, ?, 'text/csv', ?, ?)`, id, tenantId, teacher.id, name, Buffer.byteLength(content), storageKey);
  return id;
}

test('027 回填稳定非空学号、同步成员镜像并建立租户内唯一索引', async () => {
  const column = await get(`SELECT data_type, is_nullable, column_default FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'student_no'`);
  assert.deepEqual(column, { data_type: 'text', is_nullable: 'NO', column_default: "''::text" });
  assert.equal((await get('SELECT student_no FROM users WHERE id = ?', 'student-number-legacy-a')).student_no, '20260001');
  assert.equal((await get('SELECT student_no FROM users WHERE id = ?', 'student-number-legacy-blank')).student_no, '');
  const mirrors = await all(`SELECT 'course' AS kind, student_no FROM course_members
    WHERE tenant_id = ? AND user_id = 'student-number-legacy-a'
    UNION ALL
    SELECT 'class' AS kind, student_no FROM class_members
    WHERE tenant_id = ? AND user_id = 'student-number-legacy-a' ORDER BY kind`, tenantId, tenantId);
  assert.deepEqual(mirrors, [{ kind: 'class', student_no: '20260001' }, { kind: 'class', student_no: '20260001' }, { kind: 'course', student_no: '20260001' }]);
  const index = await get(`SELECT indexdef FROM pg_indexes
    WHERE schemaname = current_schema() AND indexname = 'users_tenant_student_no_unique'`);
  assert.match(index.indexdef, /UNIQUE INDEX.*\(tenant_id, student_no\).*WHERE \(student_no <> ''::text\)/);

  await run(`INSERT INTO tenants(id, name, slug) VALUES ('student-number-other-tenant', '其他租户', 'student-number-other')`);
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type, student_no)
    VALUES ('student-number-other-user', 'student-number-other-tenant', 'other@student-number.test', '其他租户学生', 'student', '20260001')`);
  assert.equal((await get('SELECT student_no FROM users WHERE id = ?', 'student-number-other-user')).student_no, '20260001');
});

test('027 在跨用户重复非空学号时明确失败且不留下部分迁移', async () => {
  let failure;
  await setup.query('BEGIN');
  try {
    await setup.query(`SET LOCAL search_path TO "${duplicateSchema}", public`);
    await setup.query(migrationSql);
  } catch (error) {
    failure = error;
  } finally {
    await setup.query('ROLLBACK');
  }
  assert.ok(failure, '重复学号必须中止迁移');
  assert.match(failure.message, /027_student_number: duplicate non-empty student_no "DUP-001"/);
  const columns = await setup.query(`SELECT column_name FROM information_schema.columns
    WHERE table_schema = $1 AND table_name = 'users' AND column_name = 'student_no'`, [duplicateSchema]);
  assert.equal(columns.rowCount, 0);
});

test('管理员发放和编辑学生时校验、持久化并唯一约束学号', async () => {
  issuedStudent = await adminCreateUser(admin, {
    name: '管理员发放学生', email: 'issued-student@student-number.test', dept: '测试学院',
    accountType: 'student', studentNo: ' 2026-ISSUED-01 ',
  });
  assert.equal(issuedStudent.accountType, 'student');
  assert.equal((await get('SELECT student_no FROM users WHERE id = ?', issuedStudent.id)).student_no, '2026-ISSUED-01');
  assert.equal((await adminUsers(admin)).find((item) => item.id === issuedStudent.id).studentNo, '2026-ISSUED-01');

  const activation = await createStudentActivation(admin, issuedStudent.id);
  const activated = await activateStudentAccount({
    tenantId, studentNo: '2026-ISSUED-01', activationCode: activation.activationCode, password: 'Activate8',
  });
  assert.equal(activated.id, issuedStudent.id);

  for (const studentNo of [undefined, '', '   ', 'A'.repeat(65), '2026\n0001', 20260001]) {
    await assert.rejects(() => adminCreateUser(admin, {
      name: '无效学号学生', email: `invalid-${randomUUID()}@student-number.test`, accountType: 'student', studentNo,
    }), (error) => error.status === 422 && error.code === 'VALIDATION_ERROR');
  }
  await assert.rejects(() => adminCreateUser(admin, {
    name: '重复学号学生', email: 'duplicate-issued@student-number.test', accountType: 'student', studentNo: '2026-ISSUED-01',
  }), (error) => error.status === 409 && error.code === 'STUDENT_NUMBER_ALREADY_EXISTS');
  await assert.rejects(() => adminCreateUser(admin, {
    name: '带学号教师', email: 'teacher-with-number@student-number.test', accountType: 'teacher',
    password: 'Teacher8', studentNo: '2026-TEACHER',
  }), (error) => error.status === 422 && error.code === 'VALIDATION_ERROR');

  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role, student_no)
    VALUES (?, ?, ?, 'student', 'OLD-NUMBER')`, tenantId, courseId, issuedStudent.id);
  await run(`INSERT INTO class_members(tenant_id, class_id, course_id, user_id, student_no)
    VALUES (?, ?, ?, ?, 'OLD-NUMBER')`, tenantId, classA, courseId, issuedStudent.id);
  const updated = await adminUpdateUser(admin, issuedStudent.id, { studentNo: ' 2026-ISSUED-02 ' });
  assert.equal(updated.student_no, '2026-ISSUED-02');
  assert.deepEqual(await all(`SELECT student_no FROM course_members WHERE tenant_id = ? AND user_id = ?`, tenantId, issuedStudent.id),
    [{ student_no: '2026-ISSUED-02' }]);
  assert.deepEqual(await all(`SELECT student_no FROM class_members WHERE tenant_id = ? AND user_id = ?`, tenantId, issuedStudent.id),
    [{ student_no: '2026-ISSUED-02' }]);
  assert.equal((await adminUsers(admin)).find((item) => item.id === issuedStudent.id).studentNo, '2026-ISSUED-02');

  for (const studentNo of ['', '2026\n0002', 'B'.repeat(65)]) {
    await assert.rejects(() => adminUpdateUser(admin, issuedStudent.id, { studentNo }),
      (error) => error.status === 422 && error.code === 'VALIDATION_ERROR');
  }
  await assert.rejects(() => adminUpdateUser(admin, issuedStudent.id, { studentNo: '20260002' }),
    (error) => error.status === 409 && error.code === 'STUDENT_NUMBER_ALREADY_EXISTS');
  assert.equal((await get('SELECT student_no FROM users WHERE id = ?', issuedStudent.id)).student_no, '2026-ISSUED-02');
  await adminUpdateUser(admin, teacher.id, { studentNo: '' });
});

test('入班审批拒绝空学号，补全后同学号写入课程和所有班级', async () => {
  const blank = await publicUser(await get('SELECT * FROM users WHERE id = ?', 'student-number-unenrolled-blank'));
  const request = await requestCourseEnrollment(blank, courseId, '空学号审批回归');
  await assert.rejects(() => reviewAccessRequest(admin, request.id, 'approve'),
    (error) => error.status === 409 && error.code === 'STUDENT_NUMBER_REQUIRED');
  assert.equal((await get('SELECT status FROM access_requests WHERE id = ?', request.id)).status, 'pending');
  assert.equal((await get(`SELECT COUNT(*)::int AS count FROM course_members
    WHERE tenant_id = ? AND user_id = ? AND course_id = ?`, tenantId, blank.id, courseId)).count, 0);
  assert.equal((await get(`SELECT COUNT(*)::int AS count FROM class_members
    WHERE tenant_id = ? AND user_id = ?`, tenantId, blank.id)).count, 0);

  await adminUpdateUser(admin, blank.id, { studentNo: '2026-LEGACY-BLANK' });
  const reviewed = await reviewAccessRequest(admin, request.id, 'approve');
  assert.equal(reviewed.status, 'approved');
  assert.equal((await get(`SELECT student_no FROM course_members
    WHERE tenant_id = ? AND course_id = ? AND user_id = ?`, tenantId, courseId, blank.id)).student_no, '2026-LEGACY-BLANK');
  assert.deepEqual(await all(`SELECT student_no FROM class_members
    WHERE tenant_id = ? AND user_id = ? ORDER BY class_id`, tenantId, blank.id),
  [{ student_no: '2026-LEGACY-BLANK' }, { student_no: '2026-LEGACY-BLANK' }]);

  const issuedRequest = await requestCourseEnrollment(issuedStudent, courseId, '已发放账号审批回归');
  await reviewAccessRequest(admin, issuedRequest.id, 'approve');
  assert.equal((await get(`SELECT COUNT(*)::int AS count FROM class_members
    WHERE tenant_id = ? AND user_id = ? AND student_no = '2026-ISSUED-02'`, tenantId, issuedStudent.id)).count, 2);
});

test('班级和教学组考试名册统一回退到账号 canonical 学号', async () => {
  await adminUpdateUser(admin, 'student-number-legacy-blank', { studentNo: '2026-LEGACY-FILLED' });
  const classExam = await createExam('student-number-exam-class', { classId: classA });
  const classRoster = await listExamResults(teacher, classExam);
  assert.equal(classRoster.items.find((item) => item.studentId === 'student-number-fallback').studentNo, '2026-FALLBACK');
  assert.ok(classRoster.items.every((item) => item.studentNo));

  const groupExam = await createExam('student-number-exam-group', { groupId });
  const groupRoster = await listExamResults(teacher, groupExam);
  assert.equal(groupRoster.items.find((item) => item.studentId === 'student-number-fallback').studentNo, '2026-FALLBACK');
  assert.equal(groupRoster.items.filter((item) => item.studentId === 'student-number-legacy-a').length, 1);
  assert.equal(new Set(groupRoster.items.map((item) => item.studentId)).size, groupRoster.items.length);

  await run(`INSERT INTO exam_roster(id, tenant_id, exam_id, student_user_id, class_id, student_no)
    VALUES (?, ?, ?, 'student-number-course-only', ?, '')`,
  randomUUID(), tenantId, classExam, classA);
  await assert.rejects(() => listExamResults(teacher, classExam),
    (error) => error.status === 409 && error.code === 'EXAM_ROSTER_STUDENT_NO_MISSING');
});

test('全课程考试从班级成员汇总真实学号并按学号精确导入成绩', async () => {
  const examId = await createExam('student-number-exam-course');
  const roster = await listExamResults(teacher, examId);
  assert.equal(roster.items.find((item) => item.studentId === 'student-number-fallback').studentNo, '2026-FALLBACK');
  assert.equal(roster.items.find((item) => item.studentId === 'student-number-legacy-a').studentNo, '20260001');
  assert.equal(roster.items.some((item) => item.studentId === 'student-number-course-only'), false);
  assert.ok(roster.items.every((item) => item.studentNo));
  assert.deepEqual(await all('SELECT DISTINCT class_id FROM exam_roster WHERE exam_id = ?', examId), [{ class_id: null }]);

  const exactFile = await createScoreFile('exact-scores.csv',
    '学号,姓名,成绩\n2026-FALLBACK,显示名不参与匹配,91\n20260001,另一个显示名,88\n');
  const batch = await createScoreImportBatch(teacher, examId, exactFile);
  assert.equal(batch.matchedCount, 2);
  assert.equal(batch.unmatchedCount, 0);
  assert.equal(batch.preview.every((row) => row.studentId && row.errors.length === 0), true);
  await confirmScoreImport(teacher, batch.batchId);
  const scores = await all(`SELECT u.id AS student_id, s.score::float8 AS score FROM exam_scores s
    JOIN users u ON u.id = s.student_user_id AND u.tenant_id = s.tenant_id
    WHERE s.exam_id = ? AND s.score_status = 'scored' ORDER BY u.id`, examId);
  assert.deepEqual(scores, [
    { student_id: 'student-number-fallback', score: 91 },
    { student_id: 'student-number-legacy-a', score: 88 },
  ]);

  const wrongCaseFile = await createScoreFile('wrong-case-scores.csv', '学号,成绩\n2026-fallback,99\n');
  const unmatched = await createScoreImportBatch(teacher, examId, wrongCaseFile);
  assert.equal(unmatched.matchedCount, 0);
  assert.equal(unmatched.unmatchedCount, 1);
  assert.deepEqual(unmatched.preview[0].errors, ['student_no_not_in_exam_roster']);
  await assert.rejects(() => confirmScoreImport(teacher, unmatched.batchId),
    (error) => error.status === 409 && error.code === 'IMPORT_PREVIEW_HAS_ERRORS');
});

test('三种考试范围遇到空学号快照均返回 409，成绩导入不会建立批次', async () => {
  const missingCourse = 'student-number-missing-course';
  const missingClass = 'student-number-missing-class';
  const missingGroup = 'student-number-missing-group';
  const missingUser = 'student-number-missing-user';
  await run(`INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, '空学号课程')`,
    missingCourse, tenantId, admin.id);
  await run(`INSERT INTO classes(id, tenant_id, course_id, name, code) VALUES (?, ?, ?, '空学号班', 'SN-MISSING')`,
    missingClass, tenantId, missingCourse);
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type, student_no)
    VALUES (?, ?, 'missing@student-number.test', '空学号学生', 'student', '')`, missingUser, tenantId);
  await run('INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, \'student\')', tenantId, missingUser);
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role, student_no)
    VALUES (?, ?, ?, 'student', '')`, tenantId, missingCourse, missingUser);
  await run(`INSERT INTO class_members(tenant_id, class_id, course_id, user_id, student_no)
    VALUES (?, ?, ?, ?, '')`, tenantId, missingClass, missingCourse, missingUser);
  await run(`INSERT INTO teaching_groups(id, tenant_id, course_id, name) VALUES (?, ?, ?, '空学号教学组')`,
    missingGroup, tenantId, missingCourse);
  await run(`INSERT INTO teaching_group_classes(tenant_id, course_id, group_id, class_id) VALUES (?, ?, ?, ?)`,
    tenantId, missingCourse, missingGroup, missingClass);

  const scopes = [
    { classId: missingClass, courseId: missingCourse },
    { groupId: missingGroup, courseId: missingCourse },
    { courseId: missingCourse },
  ];
  const examIds = [];
  for (const [index, scope] of scopes.entries()) {
    const examId = await createExam(`student-number-missing-exam-${index}`, scope);
    examIds.push(examId);
    await assert.rejects(() => listExamResults(admin, examId),
      (error) => error.status === 409 && error.code === 'EXAM_ROSTER_STUDENT_NO_MISSING');
  }
  const fileId = await createScoreFile('missing-roster-scores.csv', '学号,成绩\n2026-MISSING,90\n');
  await assert.rejects(() => createScoreImportBatch(admin, examIds[2], fileId),
    (error) => error.status === 409 && error.code === 'EXAM_ROSTER_STUDENT_NO_MISSING');
  assert.equal((await get('SELECT COUNT(*)::int AS count FROM exam_score_import_batches WHERE exam_id = ?', examIds[2])).count, 0);
});

test('管理员账号 UI 提供学生必填学号并在编辑时提交', () => {
  const source = fs.readFileSync(new URL('../public/assets/app.admin.js', import.meta.url), 'utf8');
  assert.match(source, /id="adminNewUserStudentNo"/);
  assert.match(source, /id="adminUserStudentNo"/);
  assert.match(source, /adminNewUserStudentNoField/);
  assert.match(source, /adminUserStudentNoField/);
  assert.match(source, /accountType==='student'\?\{studentNo\}:\{\}/);
  assert.match(source, /value="\$\{esc\(user\.studentNo\|\|''\)\}"/);
  assert.match(source, /<th>学号<\/th>/);
});
