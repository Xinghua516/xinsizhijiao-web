import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { config } from '../server/config.mjs';

const schema = 'xszj_preclass_digest_test_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA ${schema}`);

// Construct the application pool only after selecting the disposable schema.
config.dbSchema = schema;
config.nodeEnv = 'test';
process.env.NODE_ENV = 'test';

const { closeDb, all, get, migrate, run } = await import('../server/db.mjs');
const { publicUser } = await import('../server/auth.mjs');
const { configurePreclass, savePreclassResponse } = await import('../server/services/preclass.mjs');
const { runDuePreclassDigests } = await import('../server/services/jobs.mjs');

test.after(async () => {
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await setup.end();
});

async function createLesson(courseId, teacherId) {
  const startsAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
  const sessionId = 'session-' + randomUUID();
  await run(`INSERT INTO course_sessions(id, tenant_id, course_id, class_id, starts_at, ends_at, location, type)
    VALUES (?, 'digest-tenant', ?, 'digest-class', ?, ?, '隔离测试教室', 'lesson')`,
  sessionId, courseId, startsAt, new Date(Date.parse(startsAt) + 90 * 60 * 1000).toISOString());
  const task = await configurePreclass({ id: teacherId, tenantId: 'digest-tenant', accountType: 'teacher', roles: ['teacher'] },
    courseId, sessionId, {
      questionPrompt: '请写下本课次的问题',
      dueAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
      hotspotIds: [],
    });
  const job = await get('SELECT * FROM preclass_digest_jobs WHERE task_id = ?', task.taskId);
  assert.equal(job.status, 'pending');
  assert.ok(new Date(job.run_at) > new Date(), '下一课次的汇总任务应尚未到期');
  return { sessionId, taskId: task.taskId, jobId: job.id };
}

test('隔离 PostgreSQL schema 的课前汇总定时任务', { concurrency: 1 }, async (t) => {
  await migrate();
  assert.equal((await get('SELECT current_schema() AS name')).name, schema, '应用池必须进入随机隔离 schema');
  await run("INSERT INTO tenants(id, name, slug, is_demo) VALUES ('digest-tenant', '汇总测试学校', 'digest-test', 0)");
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type) VALUES
    ('digest-teacher', 'digest-tenant', 'teacher@digest.example.test', '汇总测试教师', 'teacher'),
    ('digest-student', 'digest-tenant', 'student@digest.example.test', '汇总测试学生', 'student')`);
  await run(`INSERT INTO user_roles(tenant_id, user_id, role) VALUES
    ('digest-tenant', 'digest-teacher', 'teacher'), ('digest-tenant', 'digest-student', 'student')`);
  await run(`INSERT INTO courses(id, tenant_id, owner_id, name) VALUES
    ('digest-course', 'digest-tenant', 'digest-teacher', '课前汇总测试课程')`);
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES
    ('digest-tenant', 'digest-course', 'digest-teacher', 'teacher'),
    ('digest-tenant', 'digest-course', 'digest-student', 'student')`);
  await run(`INSERT INTO classes(id, tenant_id, course_id, name, code) VALUES
    ('digest-class', 'digest-tenant', 'digest-course', '汇总测试班级', 'DIGEST-TEST')`);
  await run(`INSERT INTO class_members(tenant_id, course_id, class_id, user_id, student_no) VALUES
    ('digest-tenant', 'digest-course', 'digest-class', 'digest-student', '01')`);
  const teacher = await publicUser(await get("SELECT * FROM users WHERE id = 'digest-teacher'"));
  const student = await publicUser(await get("SELECT * FROM users WHERE id = 'digest-student'"));
  const lesson = await createLesson('digest-course', teacher.id);
  await savePreclassResponse(student, 'digest-course', lesson.sessionId, {
    questions: [{ content: '如何理解核心概念？' }], rankedHotspotIds: [],
  });
  await run(`UPDATE preclass_digest_jobs SET status = 'pending', attempts = 0,
    run_at = now() - interval '1 minute', last_error_code = 'FORBIDDEN' WHERE id = ?`, lesson.jobId);

  await t.test('到期任务使用真实教师完整身份生成并投递汇总', async () => {
    assert.equal(await runDuePreclassDigests(), 1);
    const job = await get('SELECT * FROM preclass_digest_jobs WHERE id = ?', lesson.jobId);
    assert.equal(job.status, 'delivered');
    assert.equal(job.last_error_code, '');
    assert.ok(job.delivered_at);
    const notifications = await all(`SELECT * FROM notifications WHERE tenant_id = ? AND user_id = ?
      AND dedupe_key = ?`, 'digest-tenant', teacher.id, `preclass-digest:${lesson.taskId}:${teacher.id}`);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].title, '课前任务汇总：课前汇总测试课程');
    assert.match(notifications[0].detail, /课前响应 1\/1，缺交 0 人/);
    assert.match(notifications[0].detail, /如何理解核心概念？/);
  });

  await t.test('重跑不会重复通知，并清除旧错误码', async () => {
    await run(`UPDATE preclass_digest_jobs SET status = 'pending', attempts = 0,
      run_at = now() - interval '1 minute', delivered_at = NULL, last_error_code = 'STALE_ERROR' WHERE id = ?`, lesson.jobId);
    assert.equal(await runDuePreclassDigests(), 1);
    const job = await get('SELECT status, last_error_code FROM preclass_digest_jobs WHERE id = ?', lesson.jobId);
    assert.deepEqual(job, { status: 'delivered', last_error_code: '' });
    assert.equal(Number((await get(`SELECT COUNT(*) AS count FROM notifications
      WHERE tenant_id = ? AND user_id = ? AND dedupe_key = ?`, 'digest-tenant', teacher.id,
    `preclass-digest:${lesson.taskId}:${teacher.id}`)).count), 1);
  });

  await t.test('没有可用教师时明确失败，不投递空汇总', async () => {
    const teacherlessLesson = await createLesson('digest-course', teacher.id);
    await run(`UPDATE preclass_digest_jobs SET status = 'pending', run_at = now() - interval '1 minute'
      WHERE id = ?`, teacherlessLesson.jobId);
    await run("UPDATE users SET status = 'disabled' WHERE id = 'digest-teacher'");
    try {
      assert.equal(await runDuePreclassDigests(), 1);
      const job = await get('SELECT status, last_error_code FROM preclass_digest_jobs WHERE id = ?', teacherlessLesson.jobId);
      assert.deepEqual(job, { status: 'pending', last_error_code: 'PRECLASS_TEACHER_NOT_FOUND' });
      assert.equal(Number((await get(`SELECT COUNT(*) AS count FROM notifications
        WHERE dedupe_key = ?`, `preclass-digest:${teacherlessLesson.taskId}:${teacher.id}`)).count), 0);
    } finally {
      await run("UPDATE users SET status = 'active' WHERE id = 'digest-teacher'");
    }
  });
});
