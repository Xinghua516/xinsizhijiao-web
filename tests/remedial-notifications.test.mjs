import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { after, before } from 'node:test';
import pg from 'pg';
import { config } from '../server/config.mjs';

// Every migration, fixture and notification assertion runs in a disposable schema.
const schema = 'xszj_remedial_notifications_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA "${schema}"`);
config.dbSchema = schema;
config.nodeEnv = 'test';
process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'remedial-notifications-test-secret';

const { all, closeDb, get, migrate, run, transaction } = await import('../server/db.mjs');
const { subscribeNotifications } = await import('../server/services/notifications.mjs');
const {
  completeRemedialTask, notifyRemedialTaskStudents, reviewRemedialCompletion,
} = await import('../server/services/remedial.mjs');

const tenantId = 'remedial-notifications-tenant';
const courseId = 'remedial-notifications-course';
const classId = 'remedial-notifications-class';
const teacher = { id: 'remedial-notifications-owner', tenantId, accountType: 'teacher', roles: ['teacher'] };
const coTeacher = { id: 'remedial-notifications-teacher', tenantId, accountType: 'teacher', roles: ['teacher'] };
const ta = { id: 'remedial-notifications-ta', tenantId, accountType: 'teacher', roles: ['teacher'] };
const inactiveTeacher = { id: 'remedial-notifications-inactive', tenantId, accountType: 'teacher', roles: ['teacher'] };
const outsiderTeacher = { id: 'remedial-notifications-outsider', tenantId, accountType: 'teacher', roles: ['teacher'] };
const admin = { id: 'remedial-notifications-admin', tenantId, accountType: 'admin', roles: ['admin'] };
const student = { id: 'remedial-notifications-student', tenantId, accountType: 'student', roles: ['student'] };
const otherStudent = { id: 'remedial-notifications-other-student', tenantId, accountType: 'student', roles: ['student'] };
const teacherTeam = [teacher.id, coTeacher.id, ta.id].sort();
const nonRecipients = [inactiveTeacher.id, outsiderTeacher.id, admin.id, otherStudent.id];
const id = (name) => `${name}-${randomUUID()}`;
let sessionSequence = 0;

before(async () => {
  await migrate();
  assert.equal((await get('SELECT current_schema() AS name')).name, schema, '应用池必须进入随机隔离 schema');
  await run('INSERT INTO tenants(id, name, slug, is_demo) VALUES (?, ?, ?, 0)', tenantId, '补学通知隔离学校', schema);
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type, status) VALUES
    (?, ?, ?, ?, 'teacher', 'active'), (?, ?, ?, ?, 'teacher', 'active'),
    (?, ?, ?, ?, 'teacher', 'active'), (?, ?, ?, ?, 'teacher', 'inactive'),
    (?, ?, ?, ?, 'teacher', 'active'), (?, ?, ?, ?, 'admin', 'active'),
    (?, ?, ?, ?, 'student', 'active'), (?, ?, ?, ?, 'student', 'active')`,
  teacher.id, tenantId, `${teacher.id}@example.test`, '课程负责教师',
  coTeacher.id, tenantId, `${coTeacher.id}@example.test`, '课程共同教师',
  ta.id, tenantId, `${ta.id}@example.test`, '课程助教',
  inactiveTeacher.id, tenantId, `${inactiveTeacher.id}@example.test`, '停用教师',
  outsiderTeacher.id, tenantId, `${outsiderTeacher.id}@example.test`, '校外教师',
  admin.id, tenantId, `${admin.id}@example.test`, '平台管理员',
  student.id, tenantId, `${student.id}@example.test`, '补学学生甲',
  otherStudent.id, tenantId, `${otherStudent.id}@example.test`, '补学学生乙');
  await run(`INSERT INTO user_roles(tenant_id, user_id, role) VALUES
    (?, ?, 'teacher'), (?, ?, 'teacher'), (?, ?, 'teacher'), (?, ?, 'teacher'),
    (?, ?, 'teacher'), (?, ?, 'admin'), (?, ?, 'student'), (?, ?, 'student')`,
  tenantId, teacher.id, tenantId, coTeacher.id, tenantId, ta.id, tenantId, inactiveTeacher.id,
  tenantId, outsiderTeacher.id, tenantId, admin.id, tenantId, student.id, tenantId, otherStudent.id);
  await run('INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?)',
    courseId, tenantId, teacher.id, '补学通知隔离课程');
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES
    (?, ?, ?, 'teacher'), (?, ?, ?, 'teacher'), (?, ?, ?, 'ta'),
    (?, ?, ?, 'teacher'), (?, ?, ?, 'student'), (?, ?, ?, 'student')`,
  tenantId, courseId, teacher.id, tenantId, courseId, coTeacher.id, tenantId, courseId, ta.id,
  tenantId, courseId, inactiveTeacher.id, tenantId, courseId, student.id, tenantId, courseId, otherStudent.id);
  await run('INSERT INTO classes(id, tenant_id, course_id, name, code) VALUES (?, ?, ?, ?, ?)',
    classId, tenantId, courseId, '补学通知隔离班', schema);
  await run(`INSERT INTO class_members(tenant_id, class_id, user_id, student_no, course_id) VALUES
    (?, ?, ?, 'RN-001', ?), (?, ?, ?, 'RN-002', ?)`,
  tenantId, classId, student.id, courseId, tenantId, classId, otherStudent.id, courseId);
});

after(async () => {
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await setup.end();
});

async function createTask({ event = '', status = 'pending', version = 1 } = {}) {
  return await transaction(async () => {
    const taskId = id('remedial-task');
    const sessionId = id('remedial-session');
    const attendanceId = id('remedial-attendance');
    const recordId = id('remedial-record');
    sessionSequence += 1;
    const startsAt = new Date(Date.UTC(2030, 0, sessionSequence, 12)).toISOString();
    const endsAt = new Date(Date.parse(startsAt) + 3600000).toISOString();
    await run(`INSERT INTO course_sessions(id, tenant_id, course_id, class_id, starts_at, ends_at, location, type)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'lesson')`, sessionId, tenantId, courseId, classId, startsAt, endsAt, '隔离教室');
    await run(`INSERT INTO attendance(id, tenant_id, course_id, class_id, course_session_id, date, class_name, course_name,
        expected, present, absent_ids, source_session_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 2, 1, ?, ?)`, attendanceId, tenantId, courseId, classId, sessionId,
    startsAt.slice(0, 10), '补学通知隔离班', '补学通知隔离课程', student.id, sessionId);
    await run(`INSERT INTO attendance_records(id, tenant_id, attendance_id, course_id, class_id, course_session_id,
        user_id, status, recorded_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'absent', ?)`, recordId, tenantId, attendanceId, courseId, classId, sessionId, student.id, teacher.id);
    await run(`INSERT INTO remedial_tasks(id, tenant_id, course_id, course_session_id, attendance_record_id,
        student_user_id, created_by, status, notification_version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, taskId, tenantId, courseId, sessionId, recordId, student.id, teacher.id, status, version);
    const task = await get('SELECT * FROM remedial_tasks WHERE id = ? AND tenant_id = ?', taskId, tenantId);
    if (event) await notifyRemedialTaskStudents(task, event);
    return task;
  });
}

async function transitionTask(task, status, { event = '', version = task.notification_version } = {}) {
  return await transaction(async () => {
    const updated = await get(`UPDATE remedial_tasks SET status = ?, notification_version = ?, completed_at = NULL, updated_at = now()
      WHERE id = ? AND tenant_id = ? RETURNING *`, status, version, task.id, task.tenant_id);
    if (event) await notifyRemedialTaskStudents(updated, event);
    return updated;
  });
}

async function attachment() {
  const fileId = id('sensitive-attachment');
  await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key)
    VALUES (?, ?, ?, ?, 'text/plain', 32, ?)`, fileId, tenantId, student.id, '敏感补学报告.txt', `${tenantId}/${fileId}.txt`);
  return { id: fileId, name: '敏感补学报告.txt' };
}

async function taskNotifications(taskId) {
  return await all(`SELECT * FROM notifications
    WHERE tenant_id = ? AND entity_type = 'remedial_task' AND entity_id = ? ORDER BY seq`, tenantId, taskId);
}

function watch(user) {
  const rows = [];
  const unsubscribe = subscribeNotifications(tenantId, user.id, (row) => rows.push(row));
  return { rows, stop: unsubscribe };
}

function hrefQuery(row) {
  const target = new URL(row.href, 'http://notifications.example.test');
  return { target, query: new URLSearchParams(target.hash.split('?')[1] || '') };
}

function assertSafeNotification(row, task, status) {
  assert.equal(row.detail, `任务：${task.id}；课次：${task.course_session_id}；状态：${status}。`);
  assert.equal(row.course_id, task.course_id);
  assert.equal(row.entity_type, 'remedial_task');
  assert.equal(row.entity_id, task.id);
  assert.ok(row.href.startsWith('#/'));
  const { query } = hrefQuery(row);
  assert.equal(query.get('task'), task.id);
  assert.equal(query.get('session'), task.course_session_id);
  assert.equal(query.get('course'), task.course_id);
  assert.equal(query.get('tab'), 'remedial');
}

test('任务创建、取消、恢复和再次取消只通知对应学生，并按 task+version+event 去重', async () => {
  const studentWatch = watch(student);
  const teacherWatch = watch(teacher);
  const otherWatch = watch(otherStudent);
  try {
    const task = await createTask({ event: 'created' });
    const createdReplay = await notifyRemedialTaskStudents(task, 'created');
    assert.equal(createdReplay.inserted, false);

    const cancelled = await transitionTask(task, 'cancelled', { event: 'cancelled' });
    assert.equal((await notifyRemedialTaskStudents(cancelled, 'cancelled')).inserted, false);
    const restored = await transitionTask(cancelled, 'pending', { event: 'restored', version: 2 });
    assert.equal((await notifyRemedialTaskStudents(restored, 'restored')).inserted, false);
    const cancelledAgain = await transitionTask(restored, 'cancelled', { event: 'cancelled', version: 2 });
    assert.equal((await notifyRemedialTaskStudents(cancelledAgain, 'cancelled')).inserted, false);
    await new Promise((resolve) => setImmediate(resolve));

    const rows = await taskNotifications(task.id);
    assert.deepEqual(rows.map((row) => row.user_id), [student.id, student.id, student.id, student.id]);
    assert.deepEqual(rows.map((row) => row.event_type), [
      'remedial.task.created', 'remedial.task.cancelled', 'remedial.task.restored', 'remedial.task.cancelled',
    ]);
    assert.deepEqual(rows.map((row) => row.dedupe_key), [
      `remedial:${task.id}:version:1:created`,
      `remedial:${task.id}:version:1:cancelled`,
      `remedial:${task.id}:version:2:restored`,
      `remedial:${task.id}:version:2:cancelled`,
    ]);
    for (const row of rows) {
      assertSafeNotification(row, task, row.event_type.endsWith('cancelled') ? 'cancelled' : 'pending');
      assert.equal(hrefQuery(row).target.hash.split('?')[0], '#/s-learning');
    }
    assert.deepEqual(studentWatch.rows.map((row) => row.id), rows.map((row) => row.id));
    assert.deepEqual(teacherWatch.rows, []);
    assert.deepEqual(otherWatch.rows, []);
    assert.deepEqual((await taskNotifications(task.id)).filter((row) => nonRecipients.includes(row.user_id)), []);
  } finally {
    studentWatch.stop();
    teacherWatch.stop();
    otherWatch.stop();
  }
});

test('提交、退回重交和审核完成通知正确 recipients，幂等重放不重复且不泄露证据或反馈', async () => {
  const watches = new Map([teacher, coTeacher, ta, inactiveTeacher, outsiderTeacher, admin, student, otherStudent].map((user) => [user.id, watch(user)]));
  const submissionSecret = '敏感补学报告-不得进入通知-SUBMISSION';
  const feedbackSecret = '敏感审核报告-不得进入通知-FEEDBACK';
  const file = await attachment();
  try {
    const task = await createTask();
    const first = await completeRemedialTask(student, task.id, {
      submissionText: submissionSecret, attachmentIds: [file.id],
    }, 'remedial-notification-submit-01');
    const replay = await completeRemedialTask(student, task.id, {
      submissionText: submissionSecret, attachmentIds: [file.id],
    }, 'remedial-notification-submit-01');
    assert.deepEqual(replay, first);

    let rows = await taskNotifications(task.id);
    assert.deepEqual(rows.map((row) => row.user_id).sort(), teacherTeam);
    assert.ok(rows.every((row) => row.event_type === 'remedial.submission.submitted'));
    assert.ok(rows.every((row) => row.dedupe_key === `remedial:${task.id}:attempt:1:submitted`));
    for (const row of rows) {
      assertSafeNotification(row, task, 'submitted');
      assert.equal(hrefQuery(row).target.hash.split('?')[0], '#/t-learning');
    }
    assert.deepEqual(watches.get(student.id).rows, []);

    const returned = await reviewRemedialCompletion(teacher, task.id, { status: 'needs_revision', feedback: feedbackSecret });
    assert.equal(returned.status, 'needs_revision');
    await assert.rejects(() => reviewRemedialCompletion(teacher, task.id, { status: 'completed', feedback: '重复审核' }),
      (error) => error.status === 409 && error.code === 'REMEDIAL_TASK_NOT_SUBMITTED');
    rows = await taskNotifications(task.id);
    const returnedNotice = rows.find((row) => row.user_id === student.id);
    assert.ok(returnedNotice);
    assert.equal(returnedNotice.event_type, 'remedial.review.needs_revision');
    assert.equal(returnedNotice.dedupe_key, `remedial:${task.id}:attempt:1:review:needs_revision`);
    assertSafeNotification(returnedNotice, task, 'needs_revision');

    const second = await completeRemedialTask(student, task.id, {
      submissionText: `${submissionSecret}-第二次`, attachmentIds: [file.id],
    }, 'remedial-notification-submit-02');
    assert.equal(second.attemptNo, 2);
    await reviewRemedialCompletion(coTeacher, task.id, { status: 'completed', feedback: `${feedbackSecret}-通过` });
    await assert.rejects(() => reviewRemedialCompletion(coTeacher, task.id, { status: 'completed', feedback: '重复完成' }),
      (error) => error.status === 409 && error.code === 'REMEDIAL_TASK_ALREADY_COMPLETED');
    await new Promise((resolve) => setImmediate(resolve));

    rows = await taskNotifications(task.id);
    for (const teacherId of teacherTeam) {
      const own = rows.filter((row) => row.user_id === teacherId);
      assert.deepEqual(own.map((row) => row.dedupe_key), [
        `remedial:${task.id}:attempt:1:submitted`, `remedial:${task.id}:attempt:2:submitted`,
      ]);
      assert.deepEqual(watches.get(teacherId).rows.map((row) => row.id), own.map((row) => row.id));
    }
    const studentRows = rows.filter((row) => row.user_id === student.id);
    assert.deepEqual(studentRows.map((row) => row.event_type), ['remedial.review.needs_revision', 'remedial.review.completed']);
    assert.deepEqual(studentRows.map((row) => row.dedupe_key), [
      `remedial:${task.id}:attempt:1:review:needs_revision`, `remedial:${task.id}:attempt:2:review:completed`,
    ]);
    assertSafeNotification(studentRows[1], task, 'completed');
    assert.equal(hrefQuery(studentRows[1]).target.hash.split('?')[0], '#/s-learning');
    assert.deepEqual(watches.get(student.id).rows.map((row) => row.id), studentRows.map((row) => row.id));
    for (const user of [inactiveTeacher, outsiderTeacher, admin, otherStudent]) {
      assert.deepEqual(watches.get(user.id).rows, []);
      assert.deepEqual(rows.filter((row) => row.user_id === user.id), []);
    }

    const serialized = JSON.stringify(rows.map((row) => [row.title, row.detail, row.href]));
    for (const secret of [submissionSecret, feedbackSecret, file.id, file.name, student.name, teacher.name]) {
      assert.ok(!serialized.includes(secret), `通知不得携带敏感内容：${secret}`);
    }
    assert.equal((await get('SELECT status FROM remedial_tasks WHERE id = ?', task.id)).status, 'completed');
    assert.deepEqual((await all('SELECT attempt_no FROM remedial_completions WHERE task_id = ? ORDER BY attempt_no', task.id))
      .map((row) => row.attempt_no), [1, 2]);
  } finally {
    for (const item of watches.values()) item.stop();
  }
});

test('补学通知随事务回滚且不推送，重试可正常提交', async () => {
  const task = await createTask();
  const watches = [teacher, coTeacher, ta, student].map(watch);
  const triggerName = 'remedial_notifications_reject_audit';
  const functionName = 'remedial_notifications_reject_audit_fn';
  try {
    await assert.rejects(transaction(async () => {
      await notifyRemedialTaskStudents(task, 'created');
      throw new Error('lifecycle rollback');
    }), /lifecycle rollback/);
    assert.deepEqual(await taskNotifications(task.id), []);
    assert.ok(watches.every((item) => item.rows.length === 0));

    await run(`CREATE FUNCTION ${functionName}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.action = 'complete' THEN RAISE EXCEPTION 'forced remedial audit failure'; END IF;
        RETURN NEW;
      END;
    $$`);
    await run(`CREATE TRIGGER ${triggerName} BEFORE INSERT ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION ${functionName}()`);
    await assert.rejects(() => completeRemedialTask(student, task.id, { submissionText: '回滚后重试' },
      'remedial-notification-rollback-01'), /forced remedial audit failure/);
    assert.equal((await get('SELECT status FROM remedial_tasks WHERE id = ?', task.id)).status, 'pending');
    assert.equal((await get('SELECT COUNT(*)::int AS count FROM remedial_completions WHERE task_id = ?', task.id)).count, 0);
    assert.deepEqual(await taskNotifications(task.id), []);
    assert.ok(watches.every((item) => item.rows.length === 0));
  } finally {
    await run(`DROP TRIGGER IF EXISTS ${triggerName} ON audit_logs`);
    await run(`DROP FUNCTION IF EXISTS ${functionName}()`);
  }

  const submitted = await completeRemedialTask(student, task.id, { submissionText: '回滚后重试' },
    'remedial-notification-rollback-01');
  assert.equal(submitted.status, 'submitted');
  const rows = await taskNotifications(task.id);
  assert.deepEqual(rows.map((row) => row.user_id).sort(), teacherTeam);
  for (const teacherId of teacherTeam) {
    assert.equal(watches.find((item) => item.rows[0]?.user_id === teacherId)?.rows.length, 1);
  }
  assert.equal(watches.find((item) => item.rows[0]?.user_id === student.id)?.rows.length || 0, 0);
  for (const item of watches) item.stop();
});
