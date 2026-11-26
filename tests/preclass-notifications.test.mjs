import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { config } from '../server/config.mjs';

const schema = 'xszj_preclass_notifications_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA ${schema}`);

// The application pool is created only after selecting the disposable schema.
config.dbSchema = schema;
config.nodeEnv = 'test';
process.env.NODE_ENV = 'test';

const { all, closeDb, get, migrate, run, transaction } = await import('../server/db.mjs');
const { configurePreclass, savePreclassResponse } = await import('../server/services/preclass.mjs');
const { runDueNotifications, runDuePreclassDigests } = await import('../server/services/jobs.mjs');
const { subscribeNotifications } = await import('../server/services/notifications.mjs');

const suffix = randomUUID().replaceAll('-', '');
const id = (name) => `${name}-${suffix}`;
const tenantId = id('tenant');
const courseId = id('course');
const classA = id('class-a');
const classB = id('class-b');
const ownerId = id('owner');
const teacherId = id('teacher');
const taId = id('ta');
const outsiderId = id('outsider');
const adminId = id('admin');
const disabledTeacherId = id('disabled-teacher');
const studentId = id('student');
const disabledStudentId = id('disabled-student');
const otherClassStudentId = id('other-class-student');
const courseOnlyStudentId = id('course-only-student');
const studentName = `隐私学生姓名-${suffix}`;
const secret = `课前私密反馈-${suffix}`;
const changedSecret = `更新后的私密反馈-${suffix}`;
const teamIds = [ownerId, teacherId, taId].sort();
const events = new Map();
const subscriptions = [];

function actor(userId, accountType, name) {
  return { id: userId, tenantId, accountType, roles: [accountType], name };
}

const owner = actor(ownerId, 'teacher', '课程负责教师');
const teacher = actor(teacherId, 'teacher', '课程教师');
const ta = actor(taId, 'teacher', '课程助教');
const outsider = actor(outsiderId, 'teacher', '无关教师');
const admin = actor(adminId, 'admin', '租户管理员');
const student = actor(studentId, 'student', studentName);
const users = [
  [ownerId, 'teacher', owner.name, 'active'], [teacherId, 'teacher', teacher.name, 'active'],
  [taId, 'teacher', ta.name, 'active'], [outsiderId, 'teacher', outsider.name, 'active'],
  [adminId, 'admin', admin.name, 'active'], [disabledTeacherId, 'teacher', '停用教师', 'disabled'],
  [studentId, 'student', studentName, 'active'], [disabledStudentId, 'student', '停用学生', 'disabled'],
  [otherClassStudentId, 'student', '其他班级学生', 'active'],
  [courseOnlyStudentId, 'student', '仅课程成员学生', 'active'],
];

function watch(user) {
  const unsubscribe = subscribeNotifications(tenantId, user.id, (row) => {
    if (!events.has(user.id)) events.set(user.id, []);
    events.get(user.id).push(row);
  });
  subscriptions.push(unsubscribe);
  events.set(user.id, []);
}

function clearEvents() {
  for (const rows of events.values()) rows.length = 0;
}

function eventRows(userId, eventType) {
  return (events.get(userId) || []).filter((row) => row.event_type === eventType);
}

async function noticeRows(userId, eventType) {
  return await all(`SELECT * FROM notifications WHERE tenant_id = ? AND user_id = ? AND event_type = ?
    ORDER BY seq`, tenantId, userId, eventType);
}

async function createLesson(label) {
  const sessionId = id(`${label}-session`);
  const startsAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
  await run(`INSERT INTO course_sessions(id, tenant_id, course_id, class_id, starts_at, ends_at, location, type)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'lesson')`, sessionId, tenantId, courseId, classA, startsAt,
  new Date(Date.parse(startsAt) + 90 * 60 * 1000).toISOString(), '隔离教室');
  const task = await configurePreclass(owner, courseId, sessionId, {
    questionPrompt: '请完成本课次反馈', dueAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(), hotspotIds: [],
  });
  const job = await get('SELECT * FROM preclass_digest_jobs WHERE task_id = ?', task.taskId);
  assert.equal(job.status, 'pending');
  return { sessionId, taskId: task.taskId, jobId: job.id };
}

async function makeDigestDue(jobId) {
  await run(`UPDATE preclass_digest_jobs SET status = 'pending', attempts = 0, locked_until = NULL,
    delivered_at = NULL, last_error_code = '', run_at = now() - interval '1 minute' WHERE id = ?`, jobId);
}

async function createDueReminder(recipientId, label) {
  const reminderId = id(`${label}-reminder`);
  const jobId = id(`${label}-reminder-job`);
  await run(`INSERT INTO reminders(id, tenant_id, course_id, owner_id, kind, title, detail, enabled, schedule,
    recipient_mode, recipient_ids_json) VALUES (?, ?, ?, ?, 'reminder', ?, ?, 1, ?, 'custom', ?)`,
  reminderId, tenantId, courseId, ownerId, '即时提醒', '提醒内容', new Date(Date.now() - 60_000).toISOString(),
  JSON.stringify([recipientId]));
  await run(`INSERT INTO notification_jobs(id, tenant_id, reminder_id, run_at, status)
    VALUES (?, ?, ?, now() - interval '1 minute', 'pending')`, jobId, tenantId, reminderId);
  return { reminderId, jobId };
}

test.after(async () => {
  for (const unsubscribe of subscriptions) unsubscribe();
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await setup.end();
});

test('课前通知流使用隔离 PostgreSQL schema', async (t) => {
  await migrate();
  assert.equal((await get('SELECT current_schema() AS name')).name, schema);
  await run('INSERT INTO tenants(id, name, slug, is_demo) VALUES (?, ?, ?, 0)', tenantId, '课前通知隔离学校', tenantId);
  for (const [userId, accountType, name, status] of users) {
    const preferences = [ownerId, teacherId, taId, studentId].includes(userId)
      ? JSON.stringify({ enabled: true, courseReminders: false })
      : JSON.stringify({ enabled: true, courseReminders: true });
    await run(`INSERT INTO users(id, tenant_id, email, name, account_type, status, notification_preferences_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, userId, tenantId, `${userId}@example.test`, name, accountType, status, preferences);
    await run('INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, ?)', tenantId, userId, accountType);
  }
  await run('INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?)', courseId, tenantId, ownerId, '课前通知测试课程');
  await run(`INSERT INTO classes(id, tenant_id, course_id, name, code) VALUES
    (?, ?, ?, 'A 班', ?), (?, ?, ?, 'B 班', ?)`, classA, tenantId, courseId, id('class-a-code'),
  classB, tenantId, courseId, id('class-b-code'));
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES
    (?, ?, ?, 'teacher'), (?, ?, ?, 'teacher'), (?, ?, ?, 'ta'), (?, ?, ?, 'teacher'),
    (?, ?, ?, 'student'), (?, ?, ?, 'student'), (?, ?, ?, 'student'), (?, ?, ?, 'student')`,
  tenantId, courseId, ownerId, tenantId, courseId, teacherId, tenantId, courseId, taId,
  tenantId, courseId, disabledTeacherId, tenantId, courseId, studentId, tenantId, courseId, disabledStudentId,
  tenantId, courseId, otherClassStudentId, tenantId, courseId, courseOnlyStudentId);
  await run(`INSERT INTO class_members(tenant_id, course_id, class_id, user_id, student_no) VALUES
    (?, ?, ?, ?, '01'), (?, ?, ?, ?, '02'), (?, ?, ?, ?, '01')`, tenantId, courseId, classA, studentId,
  tenantId, courseId, classA, disabledStudentId, tenantId, courseId, classB, otherClassStudentId);
  for (const user of [owner, teacher, ta, outsider, admin, student]) watch(user);

  let lesson;
  await t.test('发布只通知当前课次 roster 的活跃学生，且不受 courseReminders 偏好影响', async () => {
    clearEvents();
    lesson = await createLesson('main');
    const rows = await all(`SELECT * FROM notifications WHERE event_type = 'preclass.published' AND entity_id = ?`, lesson.taskId);
    assert.deepEqual(rows.map((row) => row.user_id), [studentId]);
    assert.equal(rows[0].course_id, courseId);
    assert.equal(rows[0].entity_type, 'preclass_task');
    assert.match(rows[0].href, new RegExp(`session=${lesson.sessionId}`));
    assert.ok(rows[0].dedupe_key);
    assert.deepEqual(eventRows(studentId, 'preclass.published').map((row) => row.id), [rows[0].id]);
    for (const userId of [disabledStudentId, otherClassStudentId, courseOnlyStudentId, ownerId, teacherId, taId, outsiderId, adminId]) {
      assert.equal(eventRows(userId, 'preclass.published').length, 0);
    }
  });

  await t.test('发布事务回滚不落库、不推送，重试仍只通知一次', async () => {
    clearEvents();
    let rolledBackTaskId;
    let rolledBackSessionId;
    let rolledBackDueAt;
    await assert.rejects(transaction(async () => {
      const sessionId = id('rollback-publish-session');
      const startsAt = new Date(Date.now() + 96 * 60 * 60 * 1000).toISOString();
      const dueAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
      rolledBackSessionId = sessionId;
      rolledBackDueAt = dueAt;
      await run(`INSERT INTO course_sessions(id, tenant_id, course_id, class_id, starts_at, ends_at, location, type)
        VALUES (?, ?, ?, ?, ?, ?, '隔离教室', 'lesson')`, sessionId, tenantId, courseId, classA, startsAt,
      new Date(Date.parse(startsAt) + 90 * 60 * 1000).toISOString());
      const configured = await configurePreclass(owner, courseId, sessionId, {
        questionPrompt: '回滚发布', dueAt, hotspotIds: [],
      });
      rolledBackTaskId = configured.taskId;
      throw new Error('rollback publication');
    }), /rollback publication/);
    assert.equal(await get('SELECT id FROM preclass_tasks WHERE id = ?', rolledBackTaskId), null);
    assert.equal(await get('SELECT id FROM notifications WHERE entity_id = ?', rolledBackTaskId), null);
    assert.deepEqual(eventRows(studentId, 'preclass.published'), []);

    const startsAt = new Date(Date.now() + 96 * 60 * 60 * 1000).toISOString();
    await run(`INSERT INTO course_sessions(id, tenant_id, course_id, class_id, starts_at, ends_at, location, type)
      VALUES (?, ?, ?, ?, ?, ?, '隔离教室', 'lesson')`, rolledBackSessionId, tenantId, courseId, classA, startsAt,
    new Date(Date.parse(startsAt) + 90 * 60 * 1000).toISOString());
    const retried = await configurePreclass(owner, courseId, rolledBackSessionId, {
      questionPrompt: '回滚发布', dueAt: rolledBackDueAt, hotspotIds: [],
    });
    const retriedRows = await all(`SELECT * FROM notifications WHERE event_type = 'preclass.published' AND entity_id = ?`, retried.taskId);
    assert.deepEqual(retriedRows.map((row) => row.user_id), [studentId]);
    assert.equal(eventRows(studentId, 'preclass.published').length, 1);
  });

  await t.test('提交通知教师团队且不泄露学生身份或反馈内容，重复提交不重复通知', async () => {
    clearEvents();
    const payload = { questions: [{ content: secret }], rankedHotspotIds: [] };
    await savePreclassResponse(student, courseId, lesson.sessionId, payload);
    const response = await get('SELECT * FROM preclass_responses WHERE task_id = ? AND student_user_id = ?', lesson.taskId, studentId);
    for (const userId of teamIds) {
      const rows = await noticeRows(userId, 'preclass.response.submitted');
      assert.equal(rows.length, 1);
      const row = rows[0];
      assert.equal(row.course_id, courseId);
      assert.equal(row.entity_id, lesson.taskId);
      assert.match(row.href, new RegExp(`session=${lesson.sessionId}`));
      const exposed = JSON.stringify(row);
      assert.ok(!exposed.includes(studentName));
      assert.ok(!exposed.includes(studentId));
      assert.ok(!exposed.includes(secret));
      assert.ok(!exposed.includes(response.id));
      assert.deepEqual(eventRows(userId, 'preclass.response.submitted').map((item) => item.id), [row.id]);
    }
    for (const userId of [outsiderId, adminId, disabledTeacherId]) {
      assert.equal((await noticeRows(userId, 'preclass.response.submitted')).length, 0);
    }
    const revisions = await all(`SELECT * FROM content_revisions WHERE tenant_id = ? AND entity_type = 'preclass_response' AND entity_id = ?`,
      tenantId, response.id);
    assert.deepEqual(revisions.map((row) => Number(row.revision)), [1]);
    assert.ok(!JSON.stringify(revisions).includes(secret));

    const firstUpdatedAt = response.updated_at;
    await savePreclassResponse(student, courseId, lesson.sessionId, payload);
    assert.equal(new Date((await get('SELECT updated_at FROM preclass_responses WHERE id = ?', response.id)).updated_at).toISOString(),
      new Date(firstUpdatedAt).toISOString());
    for (const userId of teamIds) {
      assert.equal((await noticeRows(userId, 'preclass.response.submitted')).length, 1);
      assert.equal(eventRows(userId, 'preclass.response.submitted').length, 1);
    }

    await savePreclassResponse(student, courseId, lesson.sessionId, { questions: [{ content: changedSecret }], rankedHotspotIds: [] });
    for (const userId of teamIds) {
      const rows = await noticeRows(userId, 'preclass.response.submitted');
      assert.equal(rows.length, 2);
      assert.equal(new Set(rows.map((row) => row.dedupe_key)).size, 2);
      assert.equal(eventRows(userId, 'preclass.response.submitted').length, 2);
      assert.ok(rows.every((row) => !JSON.stringify(row).includes(changedSecret)));
    }
    assert.deepEqual((await all('SELECT revision FROM content_revisions WHERE entity_id = ? ORDER BY revision', response.id))
      .map((row) => Number(row.revision)), [1, 2]);
  });

  await t.test('提交事务回滚不落库、不推送，重试生成唯一 revision 通知', async () => {
    const published = await createLesson('rollback-submit');
    clearEvents();
    await assert.rejects(transaction(async () => {
      await savePreclassResponse(student, courseId, published.sessionId, { questions: [{ content: '回滚提交内容' }], rankedHotspotIds: [] });
      throw new Error('rollback submission');
    }), /rollback submission/);
    assert.equal(await get('SELECT id FROM preclass_responses WHERE task_id = ?', published.taskId), null);
    assert.equal(await get(`SELECT id FROM notifications WHERE entity_id = ? AND event_type = 'preclass.response.submitted'`, published.taskId), null);
    for (const userId of teamIds) assert.deepEqual(eventRows(userId, 'preclass.response.submitted'), []);

    await savePreclassResponse(student, courseId, published.sessionId, { questions: [{ content: '正式提交内容' }], rankedHotspotIds: [] });
    for (const userId of teamIds) {
      const rows = await noticeRows(userId, 'preclass.response.submitted');
      assert.equal(rows.filter((row) => row.entity_id === published.taskId).length, 1);
      assert.equal(eventRows(userId, 'preclass.response.submitted').filter((row) => row.entity_id === published.taskId).length, 1);
    }
  });

  await t.test('只有 reminder.due 遵循 courseReminders 偏好，业务通知仍可投递', async () => {
    clearEvents();
    const blocked = await createDueReminder(ownerId, 'blocked');
    assert.equal(await runDueNotifications(), 1);
    assert.equal((await get('SELECT status FROM notification_jobs WHERE id = ?', blocked.jobId)).status, 'delivered');
    assert.equal((await noticeRows(ownerId, 'reminder.due')).length, 0);
    assert.deepEqual(eventRows(ownerId, 'reminder.due'), []);

    const allowed = await createDueReminder(outsiderId, 'allowed');
    assert.equal(await runDueNotifications(), 1);
    assert.equal((await get('SELECT status FROM notification_jobs WHERE id = ?', allowed.jobId)).status, 'delivered');
    assert.equal((await noticeRows(outsiderId, 'reminder.due')).length, 1);
    assert.equal(eventRows(outsiderId, 'reminder.due').length, 1);
  });

  await t.test('汇总就绪通知教师团队，重跑不重复落库或推送', async () => {
    await makeDigestDue(lesson.jobId);
    clearEvents();
    assert.equal(await runDuePreclassDigests(), 1);
    assert.equal((await get('SELECT status FROM preclass_digest_jobs WHERE id = ?', lesson.jobId)).status, 'delivered');
    for (const userId of teamIds) {
      const rows = await noticeRows(userId, 'preclass.digest.ready');
      assert.equal(rows.length, 1);
      assert.equal(rows[0].entity_id, lesson.taskId);
      assert.match(rows[0].detail, /课前响应 1\/1，缺交 0 人/);
      assert.ok(rows[0].detail.includes(changedSecret));
      assert.equal(eventRows(userId, 'preclass.digest.ready').length, 1);
    }
    for (const userId of [outsiderId, adminId, disabledTeacherId, studentId]) {
      assert.equal((await noticeRows(userId, 'preclass.digest.ready')).length, 0);
    }

    await makeDigestDue(lesson.jobId);
    assert.equal(await runDuePreclassDigests(), 1);
    for (const userId of teamIds) {
      assert.equal((await noticeRows(userId, 'preclass.digest.ready')).length, 1);
      assert.equal(eventRows(userId, 'preclass.digest.ready').length, 1);
    }
  });

  await t.test('汇总部分插入后失败会整体回滚且不推送，恢复后仅投递一次', async () => {
    const isolated = await createLesson('rollback-digest');
    await makeDigestDue(isolated.jobId);
    clearEvents();
    const secondTeacherId = teamIds[1];
    const triggerName = `rollback_digest_trigger_${suffix}`;
    const functionName = `rollback_digest_notification_${suffix}`;
    await run(`CREATE FUNCTION ${functionName}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.event_type = 'preclass.digest.ready' AND NEW.user_id = '${secondTeacherId}' THEN
          RAISE EXCEPTION 'force digest notification rollback';
        END IF;
        RETURN NEW;
      END;
    $$`);
    await run(`CREATE TRIGGER ${triggerName} BEFORE INSERT ON notifications
      FOR EACH ROW EXECUTE FUNCTION ${functionName}()`);
    try {
      assert.equal(await runDuePreclassDigests(), 1);
      const job = await get('SELECT status FROM preclass_digest_jobs WHERE id = ?', isolated.jobId);
      assert.equal(job.status, 'pending');
      assert.equal(await get(`SELECT id FROM notifications WHERE entity_id = ? AND event_type = 'preclass.digest.ready'`, isolated.taskId), null);
      for (const userId of teamIds) assert.deepEqual(eventRows(userId, 'preclass.digest.ready'), []);
    } finally {
      await run(`DROP TRIGGER IF EXISTS ${triggerName} ON notifications`);
      await run(`DROP FUNCTION IF EXISTS ${functionName}()`);
    }

    await makeDigestDue(isolated.jobId);
    assert.equal(await runDuePreclassDigests(), 1);
    assert.equal((await get('SELECT status FROM preclass_digest_jobs WHERE id = ?', isolated.jobId)).status, 'delivered');
    for (const userId of teamIds) {
      assert.equal((await noticeRows(userId, 'preclass.digest.ready')).filter((row) => row.entity_id === isolated.taskId).length, 1);
      assert.equal(eventRows(userId, 'preclass.digest.ready').filter((row) => row.entity_id === isolated.taskId).length, 1);
    }
  });
});
