import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { config } from '../server/config.mjs';

// Migrations and fixtures only ever run in a disposable PostgreSQL schema.
const schema = 'xszj_remedial_state_test_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA "${schema}"`);
config.dbSchema = schema;
config.nodeEnv = 'test';
process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'remedial-state-test-secret';

const { closeDb, all, get, migrate, run } = await import('../server/db.mjs');
const { saveSessionAttendance } = await import('../server/services/crud.mjs');
const { completeRemedialTask, listRemedialTasks, reviewRemedialCompletion } = await import('../server/services/remedial.mjs');

const tenantId = 'remedial-state-tenant';
const courseId = 'remedial-state-course';
const classId = 'remedial-state-class';
let teacher;
let student;

before(async () => {
  await migrate();
  assert.equal((await get('SELECT current_schema() AS name')).name, schema, '应用池必须进入随机隔离 schema');
  await run('INSERT INTO tenants(id, name, slug, is_demo) VALUES (?, ?, ?, 0)', tenantId, '补学状态机测试学校', schema);
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type)
    VALUES (?, ?, ?, ?, 'teacher'), (?, ?, ?, ?, 'student')`,
  'remedial-state-teacher', tenantId, 'teacher@remedial-state.test', '测试教师',
  'remedial-state-student', tenantId, 'student@remedial-state.test', '测试学生');
  await run(`INSERT INTO user_roles(tenant_id, user_id, role)
    VALUES (?, 'remedial-state-teacher', 'teacher'), (?, 'remedial-state-student', 'student')`, tenantId, tenantId);
  await run('INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?)', courseId, tenantId, 'remedial-state-teacher', '补学状态机测试课程');
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role)
    VALUES (?, ?, 'remedial-state-teacher', 'teacher'), (?, ?, 'remedial-state-student', 'student')`, tenantId, courseId, tenantId, courseId);
  await run('INSERT INTO classes(id, tenant_id, course_id, name, code) VALUES (?, ?, ?, ?, ?)', classId, tenantId, courseId, '补学状态机测试班', schema);
  await run(`INSERT INTO class_members(tenant_id, class_id, user_id, student_no, course_id)
    VALUES (?, ?, 'remedial-state-student', 'RS-001', ?)`, tenantId, classId, courseId);
  teacher = { id: 'remedial-state-teacher', tenantId, accountType: 'teacher', roles: ['teacher'] };
  student = { id: 'remedial-state-student', tenantId, accountType: 'student', roles: ['student'] };
});

after(async () => {
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await setup.end();
});

async function newSession() {
  const id = 'remedial-state-session-' + randomUUID();
  const startsAt = new Date(Date.now() + 24 * 3600000).toISOString();
  const endsAt = new Date(Date.parse(startsAt) + 3600000).toISOString();
  await run(`INSERT INTO course_sessions(id, tenant_id, course_id, class_id, starts_at, ends_at, location, type)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'lesson')`, id, tenantId, courseId, classId, startsAt, endsAt, '隔离测试教室');
  return await get('SELECT s.*, t.timezone FROM course_sessions s JOIN tenants t ON t.id = s.tenant_id WHERE s.id = ?', id);
}

async function markAttendance(session, status) {
  const roster = await all(`SELECT u.id FROM class_members cm JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id
    WHERE cm.tenant_id = ? AND cm.class_id = ? AND u.status = 'active' AND u.account_type = 'student' ORDER BY u.id`, tenantId, classId);
  const records = roster.map((row) => ({
    studentId: row.id,
    status: row.id === student.id ? status : 'present',
    remark: '',
  }));
  return await saveSessionAttendance(teacher, courseId, session.id, { classId, records });
}

async function newAbsentTask() {
  const session = await newSession();
  const attendance = await markAttendance(session, 'absent');
  const items = (await listRemedialTasks(student, session.id)).items;
  assert.equal(items.length, 1);
  assert.equal(items[0].status, 'pending');
  return { session, task: items[0], attendance };
}

async function taskRow(taskId) {
  return await get('SELECT * FROM remedial_tasks WHERE id = ? AND tenant_id = ?', taskId, tenantId);
}

async function completionRow(completionId) {
  return await get('SELECT * FROM remedial_completions WHERE id = ? AND tenant_id = ?', completionId, tenantId);
}

function isHttpError(status, code) {
  return (error) => error?.status === status && error?.code === code;
}

test('缺席提交后更正出勤会取消任务，且教师不能审核该提交', async () => {
  const { session, task } = await newAbsentTask();
  const first = await completeRemedialTask(student, task.id, { submissionText: '首次补学证据' }, 'remedial-attendance-first-01');
  assert.equal(first.status, 'submitted');
  assert.equal((await taskRow(task.id)).status, 'submitted');

  const corrected = await markAttendance(session, 'present');
  assert.equal(corrected.remedialDispatch.cancelled, 1);
  assert.equal((await taskRow(task.id)).status, 'cancelled');
  assert.equal((await completionRow(first.id)).status, 'submitted');

  await assert.rejects(() => reviewRemedialCompletion(teacher, task.id, { status: 'completed', feedback: '出勤已更正' }),
    isHttpError(409, 'REMEDIAL_TASK_CANCELLED'));
  assert.equal((await taskRow(task.id)).status, 'cancelled');
  assert.equal((await completionRow(first.id)).reviewed_at, null);
  await assert.rejects(() => completeRemedialTask(student, task.id, { submissionText: '取消后的新证据' }, 'remedial-attendance-cancelled-02'),
    isHttpError(409, 'REMEDIAL_TASK_CANCELLED'));
});

test('已完成补学任务不能再次提交', async () => {
  const { task } = await newAbsentTask();
  const first = await completeRemedialTask(student, task.id, { submissionText: '待审核补学证据' }, 'remedial-completed-first-01');
  await reviewRemedialCompletion(teacher, task.id, { status: 'completed', feedback: '审核通过' });
  assert.equal((await taskRow(task.id)).status, 'completed');
  assert.ok((await taskRow(task.id)).completed_at);

  await assert.rejects(() => completeRemedialTask(student, task.id, { submissionText: '已完成后的第二次内容' }, 'remedial-completed-second-02'),
    isHttpError(409, 'REMEDIAL_TASK_ALREADY_COMPLETED'));
  assert.equal((await get('SELECT COUNT(*)::int AS count FROM remedial_completions WHERE task_id = ?', task.id)).count, 1);
  assert.equal((await completionRow(first.id)).status, 'completed');
});

test('取消任务即使存在已提交证据也不能审核', async () => {
  const { task } = await newAbsentTask();
  const first = await completeRemedialTask(student, task.id, { submissionText: '仍待审核的证据' }, 'remedial-cancelled-first-01');
  await run("UPDATE remedial_tasks SET status = 'cancelled', updated_at = now() WHERE id = ? AND tenant_id = ?", task.id, tenantId);

  await assert.rejects(() => reviewRemedialCompletion(teacher, task.id, { status: 'needs_revision', feedback: '不应生效' }),
    isHttpError(409, 'REMEDIAL_TASK_CANCELLED'));
  assert.equal((await taskRow(task.id)).status, 'cancelled');
  assert.equal((await completionRow(first.id)).status, 'submitted');
  assert.equal((await completionRow(first.id)).feedback, '');
});

test('教师退回后学生可按新 attempt 重新提交并再次审核', async () => {
  const { task } = await newAbsentTask();
  const first = await completeRemedialTask(student, task.id, { submissionText: '初版补学证据' }, 'remedial-revision-first-01');
  const returned = await reviewRemedialCompletion(teacher, task.id, { status: 'needs_revision', feedback: '请补充反思' });
  assert.equal(returned.status, 'needs_revision');
  assert.equal((await taskRow(task.id)).status, 'in_progress');
  assert.equal((await taskRow(task.id)).completed_at, null);

  const second = await completeRemedialTask(student, task.id, { submissionText: '补充反思后的补学证据' }, 'remedial-revision-second-02');
  assert.equal(second.attemptNo, 2);
  assert.equal(second.status, 'submitted');
  assert.equal((await taskRow(task.id)).status, 'submitted');
  assert.equal((await completionRow(first.id)).status, 'needs_revision');
  assert.equal((await completionRow(first.id)).feedback, '请补充反思');
  assert.deepEqual((await all('SELECT attempt_no FROM remedial_completions WHERE task_id = ? ORDER BY attempt_no', task.id)).map((row) => row.attempt_no), [1, 2]);

  await reviewRemedialCompletion(teacher, task.id, { status: 'completed', feedback: '重交审核通过' });
  assert.equal((await taskRow(task.id)).status, 'completed');
  assert.equal((await completionRow(second.id)).status, 'completed');
  assert.equal((await completionRow(first.id)).status, 'needs_revision');
});

test('考勤更正取消所有未完成状态并保留已完成任务', async () => {
  for (const status of ['pending', 'in_progress', 'overdue', 'submitted', 'completed']) {
    const { session, task } = await newAbsentTask();
    if (status === 'submitted' || status === 'completed') {
      await completeRemedialTask(student, task.id, { submissionText: `${status} 状态证据` }, `remedial-status-${status}-${randomUUID()}`);
    }
    if (status === 'completed') await reviewRemedialCompletion(teacher, task.id, { status: 'completed', feedback: '保留已完成任务' });
    if (status === 'in_progress' || status === 'overdue') {
      await run('UPDATE remedial_tasks SET status = ?, updated_at = now() WHERE id = ? AND tenant_id = ?', status, task.id, tenantId);
    }
    const corrected = await markAttendance(session, 'present');
    const unfinished = status !== 'completed';
    assert.equal(corrected.remedialDispatch.cancelled, unfinished ? 1 : 0, status);
    assert.equal((await taskRow(task.id)).status, unfinished ? 'cancelled' : 'completed', status);
  }
});

test('并发审核只能成功一次，任务与最新提交状态不会回退', async () => {
  const { task } = await newAbsentTask();
  const first = await completeRemedialTask(student, task.id, { submissionText: '并发审核证据' }, 'remedial-concurrent-first-01');
  const outcomes = await Promise.allSettled([
    reviewRemedialCompletion(teacher, task.id, { status: 'completed', feedback: '通过' }),
    reviewRemedialCompletion(teacher, task.id, { status: 'needs_revision', feedback: '退回' }),
  ]);
  assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, 1);
  const rejected = outcomes.find((outcome) => outcome.status === 'rejected');
  assert.ok(rejected);
  assert.equal(rejected.reason.status, 409);

  const finalTask = await taskRow(task.id);
  const finalCompletion = await completionRow(first.id);
  assert.equal(finalCompletion.attempt_no, 1);
  if (finalTask.status === 'completed') {
    assert.equal(finalCompletion.status, 'completed');
    assert.ok(finalTask.completed_at);
  } else {
    assert.equal(finalTask.status, 'in_progress');
    assert.equal(finalCompletion.status, 'needs_revision');
    assert.equal(finalTask.completed_at, null);
  }
  assert.equal((await get("SELECT COUNT(*)::int AS count FROM audit_logs WHERE tenant_id = ? AND action = 'review_completion' AND entity_id = ?", tenantId, task.id)).count, 1);
});
