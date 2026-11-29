import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { config } from '../server/config.mjs';

const schema = `xszj_attendance_checkin_${randomUUID().replaceAll('-', '')}`;
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA ${schema}`);
config.dbSchema = schema;
config.nodeEnv = 'test';
process.env.NODE_ENV = 'test';

const { all, closeDb, get, migrate, run } = await import('../server/db.mjs');
const { publicUser } = await import('../server/auth.mjs');
const { attendanceCheckinQr, closeAttendanceCheckin, expireDueAttendanceCheckins, startAttendanceCheckin, studentActiveAttendanceCheckins, submitAttendanceCheckin, teacherAttendanceCheckinView } = await import('../server/services/attendance-checkins.mjs');

const tenantId = `checkin-tenant-${randomUUID()}`;
const courseId = `checkin-course-${randomUUID()}`;
const classId = `checkin-class-${randomUUID()}`;
const sessionId = `checkin-session-${randomUUID()}`;
const teacherId = `checkin-teacher-${randomUUID()}`;
const studentIds = [1, 2, 3].map(() => `checkin-student-${randomUUID()}`);
const outsiderId = `checkin-outsider-${randomUUID()}`;
let teacher;
let students;
let outsider;

test.after(async () => {
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await setup.end();
});

await migrate();
await run(`INSERT INTO tenants(id, name, slug) VALUES (?, ?, ?)`, tenantId, '签到回归租户', tenantId);
await run(`INSERT INTO users(id, tenant_id, email, name, account_type, status)
  VALUES (?, ?, ?, ?, 'teacher', 'active')`, teacherId, tenantId, `${teacherId}@example.test`, '签到教师');
for (const [index, studentId] of studentIds.entries()) {
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type, status, student_no)
    VALUES (?, ?, ?, ?, 'student', 'active', ?)`, studentId, tenantId, `${studentId}@example.test`, `签到学生${index + 1}`, `CI-${index + 1}`);
}
await run(`INSERT INTO users(id, tenant_id, email, name, account_type, status, student_no)
  VALUES (?, ?, ?, ?, 'student', 'active', ?)`, outsiderId, tenantId, `${outsiderId}@example.test`, '校外学生', 'CI-X');
await run(`INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?)`, courseId, tenantId, teacherId, '签到回归课程');
await run(`INSERT INTO classes(id, tenant_id, course_id, name, code) VALUES (?, ?, ?, ?, ?)`, classId, tenantId, courseId, '签到回归班', `CI-${classId}`);
const startsAt = new Date(Date.now() - 5 * 60000).toISOString();
const endsAt = new Date(Date.now() + 55 * 60000).toISOString();
await run(`INSERT INTO course_sessions(id, tenant_id, course_id, class_id, starts_at, ends_at, type)
  VALUES (?, ?, ?, ?, ?, ?, 'lesson')`, sessionId, tenantId, courseId, classId, startsAt, endsAt);
for (const studentId of [...studentIds, outsiderId]) {
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES (?, ?, ?, 'student')`, tenantId, courseId, studentId);
}
for (const [index, studentId] of studentIds.entries()) {
  await run(`INSERT INTO class_members(tenant_id, course_id, class_id, user_id, student_no)
    VALUES (?, ?, ?, ?, ?)`, tenantId, courseId, classId, studentId, `CI-${index + 1}`);
}
for (const [index, title] of ['签到课件·第一章', '签到课件·第二章'].entries()) {
  const documentId = `checkin-courseware-${index}-${randomUUID()}`;
  await run(`INSERT INTO knowledge_documents(id, tenant_id, title, version, course_id, status, source_type)
    VALUES (?, ?, ?, 'v1', ?, 'active', 'courseware')`, documentId, tenantId, title, courseId);
  await run(`INSERT INTO knowledge_passages(id, document_id, tenant_id, chapter, title, text, chapter_code, chunk_index)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0)`, `checkin-passage-${index}-${randomUUID()}`, documentId, tenantId,
  `第${index + 1}章`, title, `${title}正文`, String(index + 1).padStart(2, '0'));
}
teacher = await publicUser(await get('SELECT * FROM users WHERE id = ?', teacherId));
students = await Promise.all(studentIds.map(async (id) => publicUser(await get('SELECT * FROM users WHERE id = ?', id))));
outsider = await publicUser(await get('SELECT * FROM users WHERE id = ?', outsiderId));

async function start(title = '签到测试') {
  return startAttendanceCheckin(teacher, { courseId, classId, courseSessionId: sessionId, durationSeconds: 120 });
}

async function activeView() {
  return teacherAttendanceCheckinView(teacher, { courseId, classId, courseSessionId: sessionId });
}

test('教师只能在真实课次内发起限时签到，重复发起被拒绝', async () => {
  const futureSessionId = `future-${randomUUID()}`;
  await run(`INSERT INTO course_sessions(id, tenant_id, course_id, class_id, starts_at, ends_at, type)
    VALUES (?, ?, ?, ?, ?, ?, 'lesson')`, futureSessionId, tenantId, courseId, classId,
  new Date(Date.now() + 3600000).toISOString(), new Date(Date.now() + 7200000).toISOString());
  await assert.rejects(() => startAttendanceCheckin(teacher, { courseId, classId, courseSessionId: futureSessionId }),
    (error) => error.code === 'CHECKIN_OUTSIDE_SESSION');
  await assert.rejects(() => startAttendanceCheckin(teacher, { courseId, classId, courseSessionId: sessionId, durationSeconds: 10 }),
    (error) => error.code === 'INVALID_CHECKIN_DURATION');
  const created = await start();
  assert.match(created.code, /^[0-9]{6}$/);
  assert.equal(created.rosterCount, 3);
  assert.equal(created.status, 'open');
  const qr = await attendanceCheckinQr(teacher, created.id, 'https://course.example.edu.cn');
  assert.ok(qr.svg.startsWith('<svg'));
  assert.equal(qr.url, `https://course.example.edu.cn/#/s-home?checkin=${created.code}`);
  assert.equal(qr.code, created.code);
  await assert.rejects(() => start(), (error) => error.code === 'CHECKIN_ALREADY_ACTIVE');
  const studentView = await studentActiveAttendanceCheckins(students[0]);
  assert.equal(studentView.length, 1);
  assert.equal(studentView[0].id, created.id);
  assert.equal(studentView[0].code, undefined, '学生活动查询不得返回签到码');
});

test('学生凭码签到写入真实考勤，幂等且拒绝无效码和班级外学生', async () => {
  const view = await activeView();
  const code = view.active.code;
  await assert.rejects(() => submitAttendanceCheckin(students[0], '000000'), (error) => error.code === 'CHECKIN_NOT_ACTIVE');
  await assert.rejects(() => submitAttendanceCheckin(outsider, code), (error) => error.code === 'CHECKIN_NOT_ACTIVE');
  const first = await submitAttendanceCheckin(students[0], code);
  const replay = await submitAttendanceCheckin(students[0], code);
  assert.equal(first.status, 'present');
  assert.equal(replay.idempotent, true);
  const studentView = await studentActiveAttendanceCheckins(students[0]);
  assert.equal(studentView[0].myStatus, 'present');
  assert.ok(studentView[0].mySignedAt);
  const record = await get(`SELECT ar.* FROM attendance_records ar
    JOIN attendance a ON a.id = ar.attendance_id WHERE ar.user_id = ? AND a.course_session_id = ?`, students[0].id, sessionId);
  assert.equal(record.status, 'present');
  assert.equal(record.attendance_checkin_id, view.active.id);
  const aggregate = await get('SELECT expected, present FROM attendance WHERE course_session_id = ? AND class_id = ?', sessionId, classId);
  assert.deepEqual(aggregate, { expected: 3, present: 1 });
  const notices = await get(`SELECT COUNT(*)::int AS count FROM notifications
    WHERE tenant_id = ? AND user_id = ? AND event_type = 'attendance.checkin_succeeded'`, tenantId, students[0].id);
  assert.equal(notices.count, 1, '重复签到不得重复通知');
});

test('关闭签到将未签学生记为缺席并通过既有补学流程处理', async () => {
  const before = await activeView();
  await submitAttendanceCheckin(students[1], before.active.code);
  const closed = await closeAttendanceCheckin(teacher, before.active.id);
  assert.equal(closed.status, 'closed');
  assert.equal(closed.summary.present, 2);
  assert.equal(closed.summary.absent, 1);
  const absent = await get(`SELECT ar.status FROM attendance_records ar JOIN attendance a ON a.id = ar.attendance_id
    WHERE ar.user_id = ? AND a.course_session_id = ?`, students[2].id, sessionId);
  assert.equal(absent.status, 'absent');
  const remedial = await get(`SELECT id, status FROM remedial_tasks
    WHERE tenant_id = ? AND course_session_id = ? AND student_user_id = ?`, tenantId, sessionId, students[2].id);
  assert.equal(remedial.status, 'pending');
  const resources = await all(`SELECT resource_kind, label FROM remedial_task_resources
    WHERE tenant_id = ? AND task_id = ? ORDER BY sort_order`, tenantId, remedial.id);
  assert.equal(resources.length, 2, '未签到补学任务必须携带当前课程的有效课件');
  assert.equal(resources[0].resource_kind, 'knowledge');
  assert.equal(resources[0].label, '签到课件·第一章');
  assert.equal(resources[1].label, '签到课件·第二章');
  const notice = await get(`SELECT href, title FROM notifications
    WHERE tenant_id = ? AND user_id = ? AND event_type = 'remedial.assigned'
    ORDER BY created_at DESC LIMIT 1`, tenantId, students[2].id);
  assert.ok(notice);
  assert.match(notice.href, /tab=remedial/);
  assert.match(notice.href, new RegExp(`task=${remedial.id}`));
  const closeNotice = await get(`SELECT title, href FROM notifications
    WHERE tenant_id = ? AND user_id = ? AND event_type = 'attendance.checkin_closed'
    ORDER BY created_at DESC LIMIT 1`, tenantId, students[2].id);
  assert.match(closeNotice.title, /补学/);
  assert.match(closeNotice.href, /tab=remedial/);
  assert.match(closeNotice.href, new RegExp(`session=${sessionId}`));
  await assert.rejects(() => submitAttendanceCheckin(students[2], before.active.code), (error) => error.code === 'CHECKIN_NOT_ACTIVE');
});

test('签到码失败尝试按学生持久限速', async () => {
  await run("DELETE FROM auth_rate_limits WHERE scope = 'attendance_checkin'");
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await assert.rejects(() => submitAttendanceCheckin(outsider, '000000'), (error) => error.code === 'CHECKIN_NOT_ACTIVE');
  }
  await assert.rejects(() => submitAttendanceCheckin(outsider, '000000'), (error) => error.status === 429 && error.code === 'RATE_LIMITED');
});

test('过期签到由教师视图真实结算，不保留伪装开放状态', async () => {
  const created = await start('过期签到');
  await run(`UPDATE attendance_checkins SET starts_at = ?, expires_at = ? WHERE id = ?`,
    new Date(Date.now() - 120000).toISOString(), new Date(Date.now() - 1000).toISOString(), created.id);
  assert.equal(await expireDueAttendanceCheckins(), 1);
  const view = await activeView();
  assert.equal(view.active, null);
  const row = await get('SELECT status FROM attendance_checkins WHERE id = ?', created.id);
  assert.equal(row.status, 'expired');
});
