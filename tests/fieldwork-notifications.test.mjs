import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import net from 'node:net';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { config, projectRoot } from '../server/config.mjs';

// Every migration and fixture in this file stays in a disposable PostgreSQL schema.
const schema = 'xszj_fieldwork_notifications_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query('CREATE SCHEMA ' + schema);
config.dbSchema = schema;
config.nodeEnv = 'test';
config.aiProvider = 'demo';
config.sessionSecret = randomUUID() + randomUUID();
process.env.NODE_ENV = 'test';
process.env.AI_PROVIDER = 'demo';
process.env.SESSION_SECRET = config.sessionSecret;

const { closeDb, all, get, migrate, run } = await import('../server/db.mjs');
const { seedDatabase } = await import('../server/seed.mjs');
const { createSession, demoUser, publicUser } = await import('../server/auth.mjs');
const {
  createFieldworkRoute, updateFieldworkRoute, publishFieldworkRoute,
  setFieldworkSelection, submitFieldwork, reviewFieldworkSubmission,
  listMyFieldworkSubmissions, listFieldworkSubmissions, getFieldworkSubmissionFile,
} = await import('../server/services/fieldwork.mjs');

const suffix = randomUUID().replaceAll('-', '');
const id = (name) => `${name}-${suffix}`;
let teacher, student, otherStudent, inactiveStudent, outsider;
let teamTeacher, teamTa, inactiveTeacher, otherTeacher;
let classId, chapterId, mapMediaId;
let child;
let serverUrl = '';

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function startServer() {
  const port = await freePort();
  serverUrl = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), DB_SCHEMA: schema,
    DB_HOST: config.dbHost, DB_PORT: String(config.dbPort), DB_NAME: config.dbName,
    DB_USER: config.dbUser, DB_PASSWORD: config.dbPassword, DB_SSL_MODE: config.dbSslMode || '',
    SESSION_SECRET: config.sessionSecret, OBJECT_STORAGE_DRIVER: 'local', OBJECT_STORAGE_ENDPOINT: '',
    OBJECT_STORAGE_BUCKET: '', OBJECT_STORAGE_ACCESS_KEY: '', OBJECT_STORAGE_SECRET_KEY: '',
  };
  if (config.databaseUrl) env.DATABASE_URL = config.databaseUrl;
  else delete env.DATABASE_URL;
  child = spawn(process.execPath, ['server/index.mjs'], { cwd: projectRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (child.exitCode !== null) throw new Error('隔离服务启动失败：' + output);
    try {
      const response = await fetch(serverUrl + '/api/health');
      if (response.ok) return;
    } catch { /* Wait for the listening socket. */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('隔离服务启动超时：' + output);
}

async function stopServer() {
  if (!child || child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
  await exited;
  clearTimeout(timeout);
}

before(async () => {
  await migrate();
  await seedDatabase({ force: true });
  teacher = await demoUser();
  const cls = await get(`SELECT cl.id FROM classes cl
    JOIN class_members cm ON cm.class_id = cl.id AND cm.tenant_id = cl.tenant_id
    JOIN user_roles ur ON ur.user_id = cm.user_id AND ur.role = 'student'
    WHERE cl.tenant_id = ? AND cl.course_id = 'course-101'
    GROUP BY cl.id HAVING COUNT(*) >= 3 ORDER BY cl.id LIMIT 1`, teacher.tenantId);
  assert.ok(cls, '种子数据需要至少一个三名学生的班级');
  classId = cls.id;
  const members = await all(`SELECT u.* FROM users u JOIN class_members cm ON cm.user_id = u.id
    WHERE cm.class_id = ? AND cm.tenant_id = ? ORDER BY cm.student_no, u.id LIMIT 3`, classId, teacher.tenantId);
  student = await publicUser(members[0]);
  otherStudent = await publicUser(members[1]);
  inactiveStudent = await publicUser(members[2]);
  await run("UPDATE users SET status = 'disabled' WHERE id = ? AND tenant_id = ?", inactiveStudent.id, teacher.tenantId);
  const outside = await get(`SELECT u.* FROM users u JOIN class_members cm ON cm.user_id = u.id
    JOIN user_roles ur ON ur.user_id = u.id AND ur.role = 'student'
    WHERE u.tenant_id = ? AND cm.class_id <> ? ORDER BY u.id LIMIT 1`, teacher.tenantId, classId);
  assert.ok(outside, '种子数据需要一名其他班级学生');
  outsider = await publicUser(outside);

  teamTeacher = { id: id('team-teacher'), tenantId: teacher.tenantId, accountType: 'teacher', name: '课程教师乙' };
  teamTa = { id: id('team-ta'), tenantId: teacher.tenantId, accountType: 'teacher', name: '课程助教' };
  inactiveTeacher = { id: id('inactive-teacher'), tenantId: teacher.tenantId, accountType: 'teacher', name: '停用教师' };
  otherTeacher = { id: id('other-teacher'), tenantId: teacher.tenantId, accountType: 'teacher', name: '外课程教师' };
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type, status) VALUES
    (?, ?, ?, ?, 'teacher', 'active'), (?, ?, ?, ?, 'teacher', 'active'),
    (?, ?, ?, ?, 'teacher', 'disabled'), (?, ?, ?, ?, 'teacher', 'active')`,
  teamTeacher.id, teamTeacher.tenantId, `${teamTeacher.id}@example.test`, teamTeacher.name,
  teamTa.id, teamTa.tenantId, `${teamTa.id}@example.test`, teamTa.name,
  inactiveTeacher.id, inactiveTeacher.tenantId, `${inactiveTeacher.id}@example.test`, inactiveTeacher.name,
  otherTeacher.id, otherTeacher.tenantId, `${otherTeacher.id}@example.test`, otherTeacher.name);
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES
    (?, 'course-101', ?, 'teacher'), (?, 'course-101', ?, 'ta'), (?, 'course-101', ?, 'teacher')`,
  teacher.tenantId, teamTeacher.id, teacher.tenantId, teamTa.id, teacher.tenantId, inactiveTeacher.id);
  await run("UPDATE users SET status = 'disabled' WHERE id = ?", inactiveTeacher.id);

  chapterId = id('chapter');
  await run(`INSERT INTO course_chapters(id, tenant_id, course_id, code, title, created_by)
    VALUES (?, ?, 'course-101', ?, '研学通知隔离章节', ?)`, chapterId, teacher.tenantId, chapterId, teacher.id);
  const fileId = id('map-file');
  mapMediaId = id('map');
  await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key, entity_type, entity_id, status)
    VALUES (?, ?, ?, 'fieldwork-map.png', 'image/png', 16, ?, '', '', 'ready')`,
  fileId, teacher.tenantId, teacher.id, `${teacher.tenantId}/maps/${fileId}.png`);
  await run(`INSERT INTO media_assets(id, tenant_id, course_id, chapter_id, file_id, kind, title, ingest_status, created_by)
    VALUES (?, ?, 'course-101', ?, ?, 'fieldwork_map', '研学通知隔离地图', 'ready', ?)`,
  mapMediaId, teacher.tenantId, chapterId, fileId, teacher.id);
  await startServer();
});

test.after(async () => {
  await stopServer();
  await closeDb();
  await setup.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
  await setup.end();
});

function routePayload(title, pointNames = ['观察点甲', '观察点乙']) {
  return {
    title, instructions: '研学通知隔离回归', mapMediaId,
    points: pointNames.map((name, index) => ({
      name, markerX: 0.2 + index * 0.2, markerY: 0.7, locationNote: '隔离位置', prompt: '记录观察证据',
    })),
  };
}

async function publishedRoute(title, pointNames) {
  const route = await createFieldworkRoute(teacher, 'course-101', chapterId, routePayload(title, pointNames));
  await publishFieldworkRoute(teacher, route.id, { classIds: [classId] });
  return route;
}

async function attachment(owner, label) {
  const fileId = 'attachment-' + randomUUID();
  await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key, entity_type, entity_id, status)
    VALUES (?, ?, ?, ?, 'text/plain', 16, ?, '', '', 'ready')`,
  fileId, owner.tenantId, owner.id, `${label}.txt`, `${owner.tenantId}/fieldwork/${fileId}.txt`);
  return fileId;
}

async function notices(userId, eventType, entityId) {
  return await all(`SELECT * FROM notifications WHERE tenant_id = ? AND user_id = ?
    AND event_type = ? AND entity_id = ? ORDER BY seq`, teacher.tenantId, userId, eventType, entityId);
}

async function cookieFor(userId) {
  const session = await createSession(userId);
  return `xszj_session=${encodeURIComponent(session.token)}`;
}

test('发布路线仅通知班级活跃学生，同一版本重复发布不重复通知', async () => {
  const route = await createFieldworkRoute(teacher, 'course-101', chapterId, routePayload('发布通知路线'));
  await publishFieldworkRoute(teacher, route.id, { classIds: [classId] });
  await publishFieldworkRoute(teacher, route.id, { classIds: [classId] });
  const expected = await all(`SELECT DISTINCT cm.user_id FROM class_members cm JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id
    WHERE cm.class_id = ? AND u.account_type = 'student' AND u.status = 'active' ORDER BY cm.user_id`, classId);
  const rows = await all(`SELECT * FROM notifications WHERE tenant_id = ? AND event_type = 'fieldwork.published'
    AND entity_id = ? ORDER BY user_id`, teacher.tenantId, route.id);
  assert.deepEqual(rows.map((row) => row.user_id), expected.map((row) => row.user_id));
  assert.equal(rows.length, expected.length);
  assert.ok(rows.every((row) => row.course_id === 'course-101' && row.entity_type === 'fieldwork_route'));
  assert.ok(rows.every((row) => row.href.includes(`routeId=${route.id}`) && row.dedupe_key.endsWith(':publication:v1')));
  assert.ok(!rows.some((row) => row.user_id === inactiveStudent.id || row.user_id === outsider.id || row.user_id === teacher.id));
});

test('提交、重交和审核按课程团队/提交学生通知，幂等重放不重复且详情不含报告和附件', async () => {
  const route = await publishedRoute('提交审核通知路线');
  await setFieldworkSelection(student, route.id, [route.points[0].id]);
  await setFieldworkSelection(otherStudent, route.id, [route.points[1].id]);
  const reportSecret = `报告全文隐私-${suffix}`;
  const attachmentSecret = `附件隐私-${suffix}`;
  const firstFile = await attachment(student, attachmentSecret);
  const firstPayload = { content: reportSecret, attachmentIds: [firstFile] };
  const first = await submitFieldwork(student, route.points[0].id, firstPayload, id('submit-key'));
  assert.deepEqual(await submitFieldwork(student, route.points[0].id, firstPayload, id('submit-key')), first);
  const other = await submitFieldwork(otherStudent, route.points[1].id, { content: '另一名学生报告', attachmentIds: [] }, id('other-submit-key'));

  const submittedRows = await all(`SELECT * FROM notifications WHERE tenant_id = ? AND event_type = 'fieldwork.submitted'
    AND entity_id IN (?, ?)`, teacher.tenantId, first.id, other.id);
  const teamIds = [teacher.id, teamTeacher.id, teamTa.id].sort();
  for (const teacherId of teamIds) {
    assert.equal(submittedRows.filter((row) => row.user_id === teacherId).length, 2);
  }
  assert.equal(submittedRows.length, teamIds.length * 2);
  assert.ok(submittedRows.every((row) => row.entity_type === 'fieldwork_submission' && row.course_id === 'course-101'));
  assert.ok(submittedRows.every((row) => row.dedupe_key.includes(':submission:') && row.dedupe_key.endsWith(':v1')));
  for (const recipient of [inactiveTeacher, otherTeacher, student, otherStudent, inactiveStudent, outsider]) {
    assert.equal(submittedRows.filter((row) => row.user_id === recipient.id).length, 0);
  }
  const submittedExposure = JSON.stringify(submittedRows);
  assert.ok(!submittedExposure.includes(reportSecret));
  assert.ok(!submittedExposure.includes(attachmentSecret));
  assert.ok(!submittedExposure.includes(firstFile));

  await reviewFieldworkSubmission(teamTeacher, first.id, { status: 'needs_revision', feedback: '请补充隐私访谈证据' });
  const revisionRows = await notices(student.id, 'fieldwork.needs_revision', first.id);
  assert.equal(revisionRows.length, 1);
  assert.equal((await notices(otherStudent.id, 'fieldwork.needs_revision', first.id)).length, 0);
  const revisionTarget = new URL(revisionRows[0].href, 'https://notifications.example.test');
  const revisionQuery = new URLSearchParams(revisionTarget.hash.split('?')[1] || '');
  assert.equal(revisionTarget.hash.split('?')[0], '#/s-learning');
  assert.equal(revisionQuery.get('tab'), 'fieldwork');
  assert.equal(revisionQuery.get('routeId'), route.id);
  assert.ok(revisionQuery.get('chapterId'));
  assert.ok(!JSON.stringify(revisionRows).includes(reportSecret) && !JSON.stringify(revisionRows).includes(firstFile));

  const revisedSecret = `重交报告隐私-${suffix}`;
  const revisedFile = await attachment(student, `重交附件隐私-${suffix}`);
  const revisedPayload = { content: revisedSecret, attachmentIds: [revisedFile] };
  const revised = await submitFieldwork(student, route.points[0].id, revisedPayload, id('resubmit-key'));
  assert.deepEqual(await submitFieldwork(student, route.points[0].id, revisedPayload, id('resubmit-key')), revised);
  const resubmittedRows = await all(`SELECT * FROM notifications WHERE tenant_id = ? AND event_type = 'fieldwork.resubmitted'
    AND entity_id = ?`, teacher.tenantId, first.id);
  assert.deepEqual(resubmittedRows.map((row) => row.user_id).sort(), teamIds);
  assert.ok(resubmittedRows.every((row) => row.dedupe_key.endsWith(':v2')));
  assert.ok(!JSON.stringify(resubmittedRows).includes(revisedSecret));
  assert.ok(!JSON.stringify(resubmittedRows).includes(revisedFile));

  await reviewFieldworkSubmission(teacher, first.id, { status: 'reviewed', feedback: '审核通过' });
  const reviewedRows = await notices(student.id, 'fieldwork.reviewed', first.id);
  assert.equal(reviewedRows.length, 1);
  assert.equal((await notices(otherStudent.id, 'fieldwork.reviewed', first.id)).length, 0);
  const reviews = await all('SELECT id FROM fieldwork_reviews WHERE submission_id = ? ORDER BY created_at, id', first.id);
  assert.deepEqual([...revisionRows, ...reviewedRows].map((row) => row.dedupe_key).sort(),
    reviews.map((review) => `fieldwork:submission:${first.id}:review:${review.id}`).sort());
});

test('学生反馈视图只返回本人当前/历史提交、最新审核和授权附件链接，教师仍使用现有 submissions', async () => {
  const route = await publishedRoute('历史反馈视图路线', ['历史点位']);
  await setFieldworkSelection(student, route.id, [route.points[0].id]);
  await setFieldworkSelection(otherStudent, route.id, [route.points[0].id]);
  const oldFile = await attachment(student, '历史附件');
  const historical = await submitFieldwork(student, route.points[0].id, { content: '版本一报告', attachmentIds: [oldFile] }, id('history-key'));
  await reviewFieldworkSubmission(teacher, historical.id, { status: 'needs_revision', feedback: '第一次反馈' });
  await reviewFieldworkSubmission(teamTeacher, historical.id, { status: 'reviewed', feedback: '版本一最新审核反馈' });
  const otherHistorical = await submitFieldwork(otherStudent, route.points[0].id, { content: '其他学生隐私报告', attachmentIds: [] }, id('other-history-key'));

  const draft = await updateFieldworkRoute(teacher, route.id, routePayload('历史反馈视图路线', ['当前点位']));
  const current = await publishFieldworkRoute(teacher, route.id, { classIds: [classId] });
  assert.equal(current.version, 2);
  assert.equal(draft.draftVersion, 2);
  await setFieldworkSelection(student, route.id, [current.points[0].id]);
  const currentSubmission = await submitFieldwork(student, current.points[0].id, { content: '版本二报告', attachmentIds: [] }, id('current-key'));
  await reviewFieldworkSubmission(teacher, currentSubmission.id, { status: 'needs_revision', feedback: '版本二请补充材料' });

  const mine = await listMyFieldworkSubmissions(student, route.id);
  assert.equal(mine.items.length, 2);
  assert.ok(mine.items.every((item) => [historical.id, currentSubmission.id].includes(item.id)));
  assert.ok(mine.items.every((item) => !JSON.stringify(item).includes('其他学生隐私报告')));
  const oldView = mine.items.find((item) => item.id === historical.id);
  assert.equal(oldView.routeVersion, 1);
  assert.equal(oldView.isCurrentVersion, false);
  assert.equal(oldView.review.status, 'reviewed');
  assert.equal(oldView.review.feedback, '版本一最新审核反馈');
  assert.equal(oldView.attachments.length, 1);
  assert.equal(oldView.attachments[0].id, oldFile);
  assert.equal(oldView.attachments[0].downloadUrl,
    `/api/fieldwork-submissions/${encodeURIComponent(historical.id)}/attachments/${encodeURIComponent(oldFile)}/download`);
  const currentView = mine.items.find((item) => item.id === currentSubmission.id);
  assert.equal(currentView.routeVersion, 2);
  assert.equal(currentView.isCurrentVersion, true);
  assert.equal(currentView.status, 'needs_revision');
  assert.equal(currentView.review.feedback, '版本二请补充材料');

  const otherMine = await listMyFieldworkSubmissions(otherStudent, route.id);
  assert.deepEqual(otherMine.items.map((item) => item.id), [otherHistorical.id]);
  assert.notEqual(otherMine.items[0].id, historical.id);
  assert.notEqual(otherMine.items[0].id, currentSubmission.id);
  const teacherView = await listFieldworkSubmissions(teacher, route.id);
  assert.equal(teacherView.items.length, 3);
  assert.ok(teacherView.items.some((item) => item.studentId === otherStudent.id));
  await assert.rejects(() => listMyFieldworkSubmissions(teacher, route.id), (error) => error.status === 403);
  await assert.rejects(() => listMyFieldworkSubmissions(student, id('missing-route')), (error) => error.status === 404);
  await assert.rejects(() => getFieldworkSubmissionFile(otherStudent, historical.id, oldFile), (error) => error.status === 403);
  assert.equal((await getFieldworkSubmissionFile(student, historical.id, oldFile)).id, oldFile);

  const studentCookie = await cookieFor(student.id);
  const response = await fetch(`${serverUrl}/api/fieldwork-routes/${encodeURIComponent(route.id)}/my-submissions`, { headers: { Cookie: studentCookie } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const payload = await response.json();
  assert.deepEqual(payload.items.map((item) => item.id).sort(), [historical.id, currentSubmission.id].sort());
  const teacherCookie = await cookieFor(teacher.id);
  const forbidden = await fetch(`${serverUrl}/api/fieldwork-routes/${encodeURIComponent(route.id)}/my-submissions`, { headers: { Cookie: teacherCookie } });
  assert.equal(forbidden.status, 403);
  const unauthenticated = await fetch(`${serverUrl}/api/fieldwork-routes/${encodeURIComponent(route.id)}/my-submissions`);
  assert.equal(unauthenticated.status, 401);
});

test('前端研学卡片读取本人反馈并提供 needs_revision 重交和通知点击刷新', () => {
  const source = readFileSync(new URL('../public/assets/app.learning.fieldwork.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes('/my-submissions'));
  assert.ok(source.includes('learningFieldworkReviewHtml'));
  assert.ok(source.includes('learningFocusFieldworkResubmit'));
  assert.ok(source.includes("item.status==='needs_revision'"));
  assert.ok(source.includes('NotificationStream.openNotification=async function'));
  assert.ok(source.includes('fs.loaded=false'));
  assert.ok(index.includes("my-submissions|submissions"));
  assert.ok(index.includes('listMyFieldworkSubmissions(user, routeId)'));
});
