import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { config, projectRoot } from '../server/config.mjs';

const schema = `xszj_role_linkage_${randomUUID().replaceAll('-', '')}`;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xszj-role-linkage-'));
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA ${schema}`);
await setup.query(`SET search_path TO ${schema}`);
config.dbSchema = schema;
config.nodeEnv = 'test';
config.aiProvider = 'demo';
config.uploadDir = path.join(tempDir, 'uploads');
config.objectStorageDriver = 'local';
process.env.NODE_ENV = 'test';
process.env.AI_PROVIDER = 'demo';
process.env.SESSION_SECRET = randomUUID() + randomUUID();
process.env.OBJECT_STORAGE_DRIVER = 'local';
fs.mkdirSync(config.uploadDir, { recursive: true });

const { all, closeDb, get, migrate, run } = await import('../server/db.mjs');
const { hashPassword } = await import('../server/auth.mjs');
const { runDueNotifications } = await import('../server/services/jobs.mjs');
const knowledgeCatalogPath = path.join(tempDir, 'public-catalog.json');
const knowledgeSearchIndexPath = path.join(tempDir, 'public-search-index.json');
const catalog = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data/knowledge/public-catalog.json'), 'utf8'));
const searchIndex = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data/knowledge/public-search-index.json'), 'utf8'));
catalog.documents = [];
catalog.counts = { ...catalog.counts, documents: 0, passages: 0 };
searchIndex.chapters = [];
searchIndex.passages = [];
fs.writeFileSync(knowledgeCatalogPath, JSON.stringify(catalog));
fs.writeFileSync(knowledgeSearchIndexPath, JSON.stringify(searchIndex));
config.knowledgeCatalogPath = knowledgeCatalogPath;
config.knowledgeSearchIndexPath = knowledgeSearchIndexPath;
config.knowledgeResourceRoot = tempDir;
const tenantId = `linkage-${randomUUID()}`;
const suffix = randomUUID().replaceAll('-', '').slice(0, 8);
const password = 'linkage-test-2026';
const adminEmail = `admin-${suffix}@example.test`;
const teacherEmail = `teacher-${suffix}@example.test`;
const studentEmails = [1, 2, 3].map((index) => `student${index}-${suffix}@example.test`);
const studentNumbers = [1, 2, 3].map((index) => `LINK-${suffix}-${index}`);
const marker = (name) => `联动验收-${suffix}-${name}`;

let server;
let serverUrl = '';
const workers = new Map();
const notifications = [];
const waiters = new Set();
const pids = {};

async function freePort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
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
    SESSION_SECRET: process.env.SESSION_SECRET, AI_PROVIDER: 'demo', DEFAULT_TENANT_ID: tenantId,
    OBJECT_STORAGE_DRIVER: 'local', OBJECT_STORAGE_ENDPOINT: '', OBJECT_STORAGE_BUCKET: '',
    OBJECT_STORAGE_ACCESS_KEY: '', OBJECT_STORAGE_SECRET_KEY: '',
    UPLOAD_DIR: config.uploadDir,
    KNOWLEDGE_CATALOG_PATH: knowledgeCatalogPath,
    KNOWLEDGE_SEARCH_INDEX_PATH: knowledgeSearchIndexPath,
    KNOWLEDGE_RESOURCE_ROOT: tempDir,
  };
  if (config.databaseUrl) env.DATABASE_URL = config.databaseUrl;
  else delete env.DATABASE_URL;
  server = spawn(process.execPath, ['server/index.mjs'], { cwd: projectRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  server.stdout.on('data', (chunk) => { output += chunk; });
  server.stderr.on('data', (chunk) => { output += chunk; });
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (server.exitCode !== null) throw new Error('联动测试服务启动失败：' + output);
    try {
      const response = await fetch(serverUrl + '/api/health');
      if (response.ok) return;
    } catch { /* Wait for the listening socket. */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('联动测试服务启动超时：' + output);
}

class RoleWorker {
  constructor(role, email) {
    this.role = role;
    this.email = email;
    this.nextId = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve) => { this.resolveReady = resolve; });
    this.loggedIn = new Promise((resolve) => { this.resolveLoggedIn = resolve; });
    this.streamReady = new Promise((resolve) => { this.resolveStreamReady = resolve; });
    this.child = spawn(process.execPath, ['tests/role-session-worker.mjs', role, serverUrl, email, tenantId], {
      cwd: projectRoot, env: { ...process.env, LINKAGE_ROLE_PASSWORD: password }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    this.child.on('message', (message) => this.onMessage(message));
    this.child.stderr.on('data', (chunk) => process.stderr.write(`[${role}] ${chunk}`));
  }

  onMessage(message) {
    if (message.type === 'ready') {
      pids[this.role] = message.pid;
      this.resolveReady();
    } else if (message.type === 'logged-in') {
      this.resolveLoggedIn();
    } else if (message.type === 'stream-ready') {
      this.resolveStreamReady();
    } else if (message.type === 'notification') {
      notifications.push({ role: this.role, ...message.row });
      for (const waiter of [...waiters]) {
        if (waiter.role === this.role && waiter.predicate(message.row)) {
          clearTimeout(waiter.timer);
          waiters.delete(waiter);
          waiter.resolve(message.row);
        }
      }
    } else if (message.type === 'result') {
      const pending = this.pending.get(message.id);
      if (pending) {
        this.pending.delete(message.id);
        pending.resolve(message.result);
      }
    } else if (message.type === 'fatal' || message.type === 'stream-error') {
      for (const pending of this.pending.values()) pending.reject(new Error(message.message));
      this.pending.clear();
    }
  }

  call(command, options) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.send({ id, command, options });
    });
  }

  async api(method, requestPath, body, expected = 200, headers = {}) {
    const result = await this.call('request', { method, path: requestPath, body, headers });
    assert.equal(result.status, expected, `${this.role} ${method} ${requestPath}: ${JSON.stringify(result.body)}`);
    return result.body;
  }

  async stop() {
    if (this.child.exitCode !== null || !this.child.connected) return;
    await this.call('stop').catch(() => {});
    const exited = once(this.child, 'exit');
    this.child.disconnect();
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2000))]);
    if (this.child.exitCode === null) this.child.kill('SIGTERM');
  }
}

async function loginWorker(role, email) {
  const worker = new RoleWorker(role, email);
  workers.set(role, worker);
  await worker.ready;
  const result = await worker.call('login');
  assert.equal(result.status, 200, `${role} 登录失败：${JSON.stringify(result.body)}`);
  await Promise.all([worker.loggedIn, worker.streamReady]);
  assert.equal(worker.child.exitCode, null, `${role} 进程必须持续运行`);
  return worker;
}

function waitForNotification(role, predicate, timeoutMs = 10000) {
  const existing = notifications.find((item) => item.role === role && predicate(item));
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const waiter = { role, predicate, resolve };
    waiter.timer = setTimeout(() => {
      waiters.delete(waiter);
      reject(new Error(`${role} 未在 ${timeoutMs}ms 内收到匹配通知`));
    }, timeoutMs);
    waiters.add(waiter);
  });
}

async function stopServer() {
  for (const worker of workers.values()) await worker.stop();
  workers.clear();
  if (!server || server.exitCode !== null) return;
  const exited = once(server, 'exit');
  server.kill('SIGTERM');
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
  if (server.exitCode === null) server.kill('SIGKILL');
}

test.after(async () => {
  await stopServer();
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await setup.end();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

await migrate();
await run(`INSERT INTO tenants(id, name, slug, is_demo) VALUES (?, ?, ?, 0)`, tenantId, '五角色联动验收租户', tenantId);
await run(`INSERT INTO users(id, tenant_id, email, name, password_hash, account_type, status)
  VALUES (?, ?, ?, ?, ?, 'admin', 'active')`, `admin-${suffix}`, tenantId, adminEmail, '联动管理员', hashPassword(password));
await run(`INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, 'admin')`, tenantId, `admin-${suffix}`);

let admin;
let teacher;
let students;
let courseId;
let classId;
let chapterId;
let sessionId;
let assignmentId;
let examId;
let noteId;
let documentId;
let mediaId;
let routeId;
let pointId;
let submissionId;

test('三个学生、一个教师、一个管理员独立进程完成真实联动', async (t) => {
  await startServer();
  const authConfig = await (await fetch(serverUrl + '/api/auth/config')).json();
  assert.equal(authConfig.tenantId, tenantId, '登录、激活和找回密码必须使用服务端下发租户');
  admin = await loginWorker('admin', adminEmail);

  await t.test('管理员创建教师和三名学生，五个进程与 SSE 均存活', async () => {
    const teacherResult = await admin.api('POST', '/api/admin/users', {
      name: '联动教师', email: teacherEmail, dept: '教学测试部', accountType: 'teacher', password,
    }, 201);
    teacher = await loginWorker('teacher', teacherEmail);
    assert.equal(teacherResult.user.accountType, 'teacher');
    students = [];
    for (let index = 0; index < 3; index += 1) {
      const created = await admin.api('POST', '/api/admin/users', {
        name: `联动学生${index + 1}`, email: studentEmails[index], dept: '学习测试部',
        accountType: 'student', password, studentNo: studentNumbers[index],
      }, 201);
      assert.equal((await get('SELECT student_no FROM users WHERE email = ?', studentEmails[index])).student_no, studentNumbers[index]);
      students.push(await loginWorker(`student${index + 1}`, studentEmails[index]));
    }
    assert.equal(workers.size, 5);
    assert.equal(new Set(Object.values(pids)).size, 5);
    for (const worker of workers.values()) assert.equal(worker.child.exitCode, null);
    const ops = await admin.api('GET', '/api/admin/ops');
    assert.ok(ops.notifications.streams.connections >= 5, '管理员应观测到五个实时通知连接');
  });

  await t.test('教师建课建班，直加两人与审批第三人后课程名单一致', async () => {
    const course = await teacher.api('POST', '/api/data/courses', { name: marker('课程'), term: '2026-2027-1' }, 201);
    courseId = course.id;
    const cls = await teacher.api('POST', '/api/data/classes', {
      course_id: courseId, name: marker('班级'), code: `C-${suffix}`, capacity: 3,
    }, 201);
    classId = cls.id;
    const group = await teacher.api('POST', '/api/data/teaching_groups', {
      course_id: courseId, name: marker('合班教学组'),
    }, 201);
    await teacher.api('POST', `/api/teaching-groups/${group.id}/classes/${classId}`, {});
    assert.ok((await teacher.api('GET', '/api/bootstrap')).teachingGroupClasses.some((row) => row.group_id === group.id && row.class_id === classId));
    await teacher.api('DELETE', `/api/teaching-groups/${group.id}/classes/${classId}`);
    assert.equal((await teacher.api('GET', '/api/bootstrap')).teachingGroupClasses.some((row) => row.group_id === group.id && row.class_id === classId), false);
    for (let index = 0; index < 2; index += 1) {
      await teacher.api('POST', `/api/courses/${courseId}/members`, {
        email: studentEmails[index], role: 'student', classId, studentNo: studentNumbers[index],
      }, 201);
      await waitForNotification(`student${index + 1}`, (row) => row.event_type === 'course_member.added' && row.course_id === courseId);
    }
    await students[2].api('POST', '/api/access/course', { courseId, message: '申请加入联动测试课程' }, 201);
    const pending = await admin.api('GET', '/api/admin/access-requests?status=pending');
    const thirdStudentId = (await get('SELECT id FROM users WHERE email = ?', studentEmails[2])).id;
    const access = pending.items.find((row) => row.user_id === thirdStudentId);
    assert.ok(access, '管理员应看到第三名学生的入课申请');
    await admin.api('PATCH', `/api/admin/access-requests/${access.id}`, { action: 'approve' });
    await waitForNotification('student3', (row) => row.event_type === 'course_enrollment.approved' && row.course_id === courseId);
    const members = await teacher.api('GET', `/api/courses/${courseId}/members`);
    assert.equal(members.items.filter((row) => row.role === 'student').length, 3);
    for (const student of students) {
      const bootstrap = await student.api('GET', '/api/bootstrap');
      assert.ok(bootstrap.courses.some((row) => row.id === courseId));
    }
  });

  await t.test('教师知识与课次数据实时对学生可见', async () => {
    const chapter = await teacher.api('POST', `/api/courses/${courseId}/chapters`, {
      code: `CH-${suffix}`, title: marker('章节'),
    }, 201);
    chapterId = chapter.id;
    const startsAt = new Date(Date.now() + 2 * 86400000).toISOString();
    const endsAt = new Date(Date.parse(startsAt) + 3600000).toISOString();
    const session = await teacher.api('POST', '/api/data/course_sessions', {
      course_id: courseId, class_id: classId, starts_at: startsAt, ends_at: endsAt,
      location: '联动教室', type: 'lesson',
    }, 201);
    sessionId = session.id;
    const note = await teacher.api('POST', '/api/knowledge/notes', {
      courseId, title: marker('知识点'), content: '第一版真实知识内容', tags: ['联动'], folder: '测试',
    }, 201);
    noteId = note.id;
    const updated = await teacher.api('PATCH', `/api/knowledge/notes/${noteId}`, { content: '教师更新后的真实知识内容' });
    const studentNote = await students[0].api('GET', `/api/knowledge/notes/${noteId}`);
    assert.match(studentNote.content_md, /教师更新后的真实知识内容/);
    const document = await teacher.api('POST', '/api/knowledge/documents', {
      courseId, title: marker('课件'), source: '联动测试', version: '1', passages: [
        { title: '检索片段', text: '用于验证师生知识检索的真实内容', chapterCode: '1' },
      ],
    }, 201);
    documentId = document.id;
    const documents = await students[1].api('GET', '/api/knowledge/documents');
    assert.ok(documents.items.some((row) => row.id === documentId));
  });

  await t.test('发布作业后三名学生收通知，提交与发布成绩只反馈提交者', async () => {
    const assignment = await teacher.api('POST', '/api/data/assignments', {
      course_id: courseId, class_id: classId, title: marker('实践作业'), requirements: '提交真实报告', status: 'published',
    }, 201);
    assignmentId = assignment.id;
    for (let index = 0; index < 3; index += 1) {
      await waitForNotification(`student${index + 1}`, (row) => row.event_type === 'assignment.created' && row.entity_id === assignmentId);
    }
    const submission = await students[0].api('POST', '/api/submissions', {
      assignmentId, content: '学生一提交的真实实践报告',
    }, 201);
    submissionId = submission.id;
    const evidence = await students[0].api('POST', '/api/files', {
      name: `${suffix}-evidence.txt`, mime: 'text/plain', dataBase64: Buffer.from(marker('学生作业证据')).toString('base64'),
      entityType: 'submission', entityId: submissionId,
    }, 201);
    const teacherFiles = await teacher.api('GET', `/api/files?entityType=submission&entityId=${submissionId}`);
    assert.ok(teacherFiles.items.some((row) => row.id === evidence.id));
    const evidenceDownload = await teacher.call('request', { path: `/api/files/${evidence.id}/download` });
    assert.equal(evidenceDownload.status, 200);
    assert.match(evidenceDownload.body, /学生作业证据/);
    assert.deepEqual((await students[1].api('GET', `/api/files?entityType=submission&entityId=${submissionId}`)).items, []);
    await students[1].api('GET', `/api/files/${evidence.id}/download`, undefined, 404);
    await waitForNotification('teacher', (row) => row.event_type === 'assignment.submitted' && row.entity_id === submissionId);
    await students[1].api('GET', `/api/submissions/${submissionId}/revisions`, undefined, 403);
    await teacher.api('POST', `/api/submissions/${submissionId}/finalize`, {
      score: 92, feedback: '报告完整，证据真实', publish: true,
    });
    await waitForNotification('student1', (row) => row.event_type === 'submission.grade_published' && row.entity_id === submissionId);
    const bootstrap = await students[0].api('GET', '/api/bootstrap');
    const own = bootstrap.assignments.find((row) => row.assignment_id === assignmentId);
    assert.equal(own.score, 92);
    assert.equal(own.feedback, '报告完整，证据真实');
    const other = (await students[1].api('GET', '/api/bootstrap')).assignments.find((row) => row.assignment_id === assignmentId);
    assert.equal(other.score, null);
  });

  await t.test('课前任务三人提交后教师汇总为三人', async () => {
    await teacher.api('PUT', `/api/courses/${courseId}/sessions/${sessionId}/preclass/config`, {
      questionPrompt: '本节课最需要理解的问题是什么？', dueAt: new Date(Date.now() + 86400000).toISOString(), hotspotIds: [],
    });
    for (let index = 0; index < 3; index += 1) {
      await waitForNotification(`student${index + 1}`, (row) => row.event_type === 'preclass.published' && row.course_id === courseId);
      await students[index].api('PUT', `/api/courses/${courseId}/sessions/${sessionId}/preclass/response`, {
        questions: [{ content: `学生${index + 1}的真实课前问题` }], rankedHotspotIds: [],
      });
      await waitForNotification('teacher', (row) => row.event_type === 'preclass.response.submitted' && row.entity_type === 'preclass_task');
    }
    const summary = await teacher.api('GET', `/api/courses/${courseId}/sessions/${sessionId}/preclass/summary`);
    assert.equal(summary.responseCount, 3);
    assert.equal(summary.rosterCount, 3);
  });

  await t.test('学生提问教师答复，双向通知与答案持久化', async () => {
    const question = await students[1].api('POST', `/api/courses/${courseId}/questions`, {
      question: marker('真实课堂问题'), category: '概念理解', classId, anonymous: false,
    }, 201);
    await waitForNotification('teacher', (row) => row.event_type === 'question.created' && row.entity_id === question.id);
    const answer = await teacher.api('POST', `/api/questions/${question.id}/answers`, { content: marker('教师真实答复') }, 201, {
      'Idempotency-Key': `answer-${question.id}`,
    });
    await waitForNotification('student2', (row) => row.event_type === 'question.answer.created' && row.entity_id === question.id);
    const detail = await students[1].api('GET', `/api/questions/${question.id}`);
    assert.equal(detail.status, 'answered');
    const answers = await students[1].api('GET', `/api/questions/${question.id}/answers`);
    assert.equal(answers.items[0].id, answer.id);
  });

  await t.test('考勤缺席自动生成补学，学生提交教师审核后回写', async () => {
    const userIds = [];
    for (let index = 0; index < 3; index += 1) userIds.push((await get('SELECT id FROM users WHERE email = ?', studentEmails[index])).id);
    const result = await teacher.api('PUT', `/api/courses/${courseId}/sessions/${sessionId}/attendance`, {
      classId,
      records: [
        { studentId: userIds[0], status: 'present', remark: '' },
        { studentId: userIds[1], status: 'absent', remark: '联动缺勤' },
        { studentId: userIds[2], status: 'leave', remark: '已请假' },
      ],
    });
    assert.equal(result.remedialDispatch.created, 1);
    await waitForNotification('student2', (row) => row.event_type === 'attendance.changed' && row.course_id === courseId);
    const tasks = await students[1].api('GET', '/api/remedial-tasks');
    const task = tasks.items.find((row) => row.courseSessionId === sessionId);
    assert.ok(task);
    assert.equal((await students[0].api('GET', '/api/remedial-tasks')).items.some((row) => row.id === task.id), false);
    const remedialFile = await teacher.api('POST', '/api/files', {
      name: `${suffix}-remedial.txt`, mime: 'text/plain', dataBase64: Buffer.from(marker('补学资料')).toString('base64'),
      entityType: 'course', entityId: courseId,
    }, 201);
    await teacher.api('PUT', `/api/remedial-tasks/${task.id}/resources`, {
      resources: [{ kind: 'file', id: remedialFile.id }],
    });
    const taskWithResources = (await students[1].api('GET', '/api/remedial-tasks')).items.find((row) => row.id === task.id);
    assert.ok(taskWithResources.resources.some((row) => row.id === remedialFile.id && row.kind === 'file'));
    await students[1].api('POST', `/api/remedial-tasks/${task.id}/completions`, {
      submissionText: '学生二真实补学记录', attachmentIds: [],
    }, 201, { 'Idempotency-Key': `remedial-${task.id}` });
    await waitForNotification('teacher', (row) => row.event_type === 'remedial.submission.submitted' && row.entity_id === task.id);
    await teacher.api('PATCH', `/api/remedial-tasks/${task.id}/review`, { status: 'completed', feedback: '补学证据通过' });
    await waitForNotification('student2', (row) => row.event_type === 'remedial.review.completed' && row.entity_id === task.id);
    const refreshed = (await students[1].api('GET', '/api/remedial-tasks')).items.find((row) => row.id === task.id);
    assert.equal(refreshed.status, 'completed');
    assert.equal(refreshed.latestCompletion.feedback, '补学证据通过');
  });

  await t.test('教师发起限时签到，三名学生凭码或未签状态进入真实考勤', async () => {
    const startsAt = new Date(Date.now() - 60000).toISOString();
    const endsAt = new Date(Date.now() + 10 * 60000).toISOString();
    const session = await teacher.api('POST', '/api/data/course_sessions', {
      course_id: courseId, class_id: classId, starts_at: startsAt, ends_at: endsAt,
      location: '签到教室', type: 'lesson',
    }, 201);
    const checkin = await teacher.api('POST', '/api/attendance/checkins', {
      courseId, classId, courseSessionId: session.id, durationSeconds: 120,
    }, 201);
    assert.match(checkin.code, /^[0-9]{6}$/);
    for (let index = 0; index < 3; index += 1) {
      await waitForNotification(`student${index + 1}`, (row) => row.event_type === 'attendance.checkin_started' && row.entity_id === checkin.id);
      const active = await students[index].api('GET', '/api/attendance/checkins/active');
      assert.ok(active.items.some((row) => row.id === checkin.id));
    }
    await students[2].api('POST', '/api/attendance/checkins/sign', { code: '000000' }, 404);
    for (let index = 0; index < 2; index += 1) {
      const signed = await students[index].api('POST', '/api/attendance/checkins/sign', { code: checkin.code }, 201);
      assert.equal(signed.status, 'present');
      await waitForNotification(`student${index + 1}`, (row) => row.event_type === 'attendance.checkin_succeeded' && row.entity_id === checkin.id);
      await waitForNotification('teacher', (row) => row.event_type === 'attendance.checkin_received' && row.entity_id === checkin.id);
    }
    const live = await teacher.api('GET', `/api/attendance/checkins/teacher?courseId=${courseId}&sessionId=${session.id}&classId=${classId}`);
    assert.equal(live.active.signedCount, 2);
    assert.equal(live.records.filter((row) => row.status === 'present').length, 2);
    await teacher.api('POST', `/api/attendance/checkins/${checkin.id}/close`, {});
    await waitForNotification('student3', (row) => row.event_type === 'attendance.checkin_closed' && row.entity_id === checkin.id);
    const attendance = await teacher.api('GET', `/api/courses/${courseId}/sessions/${session.id}/attendance?classId=${classId}`);
    assert.equal(attendance.summary.present, 2);
    assert.equal(attendance.summary.absent, 1);
    const remedial = await students[2].api('GET', '/api/remedial-tasks');
    assert.ok(remedial.items.some((row) => row.courseSessionId === session.id && row.status === 'pending'));
    const history = await students[2].api('GET', '/api/me/attendance');
    assert.ok(history.items.some((row) => row.status === 'absent' && row.starts_at === session.starts_at));
  });

  await t.test('研学地图发布、选点提交、退回重交与教师复核形成闭环', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6nWQAAAAASUVORK5CYII=', 'base64');
    const intent = await teacher.api('POST', `/api/courses/${courseId}/media/upload-intents`, {
      kind: 'fieldwork_map', fileName: `${suffix}.png`, mimeType: 'image/png', sizeBytes: png.length,
      title: marker('研学地图'), chapterId,
    }, 201);
    const uploaded = await teacher.call('request', {
      method: intent.upload.method || 'PUT', path: intent.upload.url, bodyBase64: png.toString('base64'),
      headers: intent.upload.headers || {}, absolute: true,
    });
    assert.equal(uploaded.status, 200);
    await teacher.api('POST', `/api/media/${intent.mediaId}/complete`, { sizeBytes: png.length });
    mediaId = intent.mediaId;
    await teacher.api('POST', `/api/media/${mediaId}/publish`, { classIds: [classId] });
    const studentMedia = await students[0].api('GET', `/api/courses/${courseId}/media`);
    assert.ok(studentMedia.items.some((row) => row.id === mediaId));
    assert.ok((await students[0].api('GET', `/api/media/${mediaId}/playback`)).url);
    const route = await teacher.api('POST', `/api/courses/${courseId}/chapters/${chapterId}/fieldwork-routes`, {
      title: marker('研学路线'), mapMediaId: mediaId, instructions: '完成真实点位观察',
      points: [{ name: '观察点', markerX: 0.5, markerY: 0.5, locationNote: '测试位置', prompt: '记录证据' }],
    }, 201);
    routeId = route.id;
    pointId = route.points[0].id;
    await teacher.api('POST', `/api/fieldwork-routes/${routeId}/publish`, { classIds: [classId] });
    const visible = await students[0].api('GET', `/api/courses/${courseId}/chapters/${chapterId}/fieldwork-routes`);
    assert.ok(visible.items.some((row) => row.id === routeId));
    await students[1].api('POST', `/api/fieldwork-points/${pointId}/submissions`, {
      content: '未选点不得提交', attachmentIds: [],
    }, 403, { 'Idempotency-Key': `fieldwork-denied-${pointId}` });
    await students[0].api('PUT', `/api/fieldwork-routes/${routeId}/selections`, { pointIds: [pointId] });
    const first = await students[0].api('POST', `/api/fieldwork-points/${pointId}/submissions`, {
      content: '学生一首次研学记录', attachmentIds: [],
    }, 201, { 'Idempotency-Key': `fieldwork-first-${pointId}` });
    await waitForNotification('teacher', (row) => row.event_type === 'fieldwork.submitted' && row.entity_id === first.id);
    const teacherSubmissions = await teacher.api('GET', `/api/fieldwork-routes/${routeId}/submissions`);
    assert.ok(teacherSubmissions.items.some((row) => row.id === first.id));
    await teacher.api('PATCH', `/api/fieldwork-submissions/${first.id}/review`, { status: 'needs_revision', feedback: '请补充观察证据' });
    await waitForNotification('student1', (row) => row.event_type === 'fieldwork.needs_revision' && row.entity_id === first.id);
    const second = await students[0].api('POST', `/api/fieldwork-points/${pointId}/submissions`, {
      content: '学生一补充后的研学记录', attachmentIds: [],
    }, 201, { 'Idempotency-Key': `fieldwork-second-${pointId}` });
    assert.equal(second.id, first.id);
    await teacher.api('PATCH', `/api/fieldwork-submissions/${second.id}/review`, { status: 'reviewed', feedback: '证据完整' });
    await waitForNotification('student1', (row) => row.event_type === 'fieldwork.reviewed' && row.entity_id === first.id);
    const mine = await students[0].api('GET', `/api/fieldwork-routes/${routeId}/my-submissions`);
    assert.equal(mine.items.find((row) => row.id === first.id).status, 'reviewed');
    assert.equal((await students[1].api('GET', `/api/fieldwork-routes/${routeId}/my-submissions`)).items.length, 0);
  });

  await t.test('视频发布、续播进度与教师班级学情真实联动', async () => {
    const video = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex');
    const intent = await teacher.api('POST', `/api/courses/${courseId}/media/upload-intents`, {
      kind: 'video', fileName: `${suffix}.mp4`, mimeType: 'video/mp4', sizeBytes: video.length,
      title: marker('课程视频'), chapterId,
    }, 201);
    const uploaded = await teacher.call('request', {
      method: intent.upload.method || 'PUT', path: intent.upload.url, bodyBase64: video.toString('base64'),
      headers: intent.upload.headers || {}, absolute: true,
    });
    assert.equal(uploaded.status, 200);
    await teacher.api('POST', `/api/media/${intent.mediaId}/complete`, { sizeBytes: video.length });
    await teacher.api('POST', `/api/media/${intent.mediaId}/publish`, { classIds: [classId] });
    const firstPlayback = await students[0].api('GET', `/api/media/${intent.mediaId}/playback`);
    assert.ok(firstPlayback.url);
    const progress = await students[0].api('PUT', `/api/media/${intent.mediaId}/progress`, {
      positionSeconds: 30, durationSeconds: 100,
    });
    assert.equal(progress.positionSeconds, 30);
    const resumed = await students[0].api('GET', `/api/media/${intent.mediaId}/playback`);
    assert.equal(resumed.resumePositionSeconds, 30);
    const classProgress = await teacher.api('GET', `/api/media/${intent.mediaId}/progress?classId=${classId}`);
    assert.equal(classProgress.items.find((row) => row.studentName === '联动学生1').positionSeconds, 30);
    assert.equal(classProgress.items.find((row) => row.studentName === '联动学生2').status, 'not_started');
    await teacher.api('POST', `/api/media/${intent.mediaId}/unpublish`, {});
    await students[0].api('GET', `/api/media/${intent.mediaId}/playback`, undefined, 404);
  });

  await t.test('考试成绩导入发布后三名学生只看到本人成绩，管理员可导出', async () => {
    const exam = await teacher.api('POST', '/api/data/exams', {
      course_id: courseId, class_id: classId, label: marker('期末考试'), exam_at: new Date(Date.now() + 7 * 86400000).toISOString(),
    }, 201);
    examId = exam.id;
    const csv = `学号,成绩,状态\n${studentNumbers[0]},88,\n${studentNumbers[1]},76,\n${studentNumbers[2]},,缺考\n`;
    const file = await teacher.api('POST', '/api/files', {
      name: `${suffix}-scores.csv`, mime: 'text/csv', dataBase64: Buffer.from(csv).toString('base64'),
    }, 201);
    const batch = await teacher.api('POST', `/api/exams/${examId}/score-imports`, { fileId: file.id }, 201);
    assert.equal(batch.matchedCount, 3);
    await teacher.api('POST', `/api/score-imports/${batch.batchId}/confirm`, {});
    await teacher.api('POST', `/api/exams/${examId}/results`, {});
    for (let index = 0; index < 3; index += 1) {
      await waitForNotification(`student${index + 1}`, (row) => row.event_type === 'exam.results_published' && row.entity_id === examId);
    }
    for (let index = 0; index < 3; index += 1) {
      const result = await students[index].api('GET', `/api/me/exams/${examId}/result`);
      assert.equal(result.result.status, index < 2 ? 'scored' : 'absent');
      if (index < 2) assert.equal(Number(result.result.score), index === 0 ? 88 : 76);
      else assert.equal(result.result.status, 'absent');
    }
    const exported = await admin.call('request', { path: `/api/admin/exams/${examId}/export.csv` });
    assert.equal(exported.status, 200);
    assert.match(exported.body, /学号/);
    assert.match(exported.body, new RegExp(studentNumbers[0]));
    const firstStudentId = (await get('SELECT id FROM users WHERE email = ?', studentEmails[0])).id;
    await teacher.api('PATCH', `/api/exams/${examId}/scores/${firstStudentId}`, {
      status: 'scored', score: 90, reason: '复核发现加分项',
    });
    await waitForNotification('student1', (row) => row.event_type === 'exam.score_corrected' && row.entity_id === examId);
    assert.equal(Number((await students[0].api('GET', `/api/me/exams/${examId}/result`)).result.score), 90);
  });

  await t.test('管理员知识资源草稿、发布、检索、下载与撤回真实影响师生', async () => {
    const resourceId = `linkage-resource-${suffix}`;
    const source = marker('管理员知识资源原文');
    const file = await admin.api('POST', '/api/files', {
      name: `${suffix}-resource.txt`, mime: 'text/plain', dataBase64: Buffer.from(source).toString('base64'),
    }, 201);
    await admin.api('POST', '/api/knowledge/resources', {
      fileId: file.id, kind: 'courseware', title: marker('公共知识资源'), documentId: resourceId,
      publishNow: false, passages: [{ title: marker('资源片段'), text: source, chapter: '联动章节' }],
    }, 201);
    await students[0].api('GET', `/api/knowledge/resources/${resourceId}`, undefined, 404);
    await admin.api('POST', `/api/knowledge/resources/${resourceId}/publish`, {});
    const resource = await students[0].api('GET', `/api/knowledge/resources/${resourceId}`);
    assert.equal(resource.id, resourceId);
    const search = await students[1].api('GET', '/api/knowledge/search?q=' + encodeURIComponent(marker('资源片段')));
    assert.ok(search.items.some((row) => row.documentId === resourceId));
    const download = await students[0].call('request', { path: `/api/knowledge/resources/${resourceId}/download` });
    assert.equal(download.status, 200);
    assert.match(download.body, /管理员知识资源原文/);
    await admin.api('POST', `/api/knowledge/resources/${resourceId}/withdraw`, {});
    await students[0].api('GET', `/api/knowledge/resources/${resourceId}`, undefined, 404);
    await admin.api('DELETE', `/api/knowledge/resources/${resourceId}`);
  });

  await t.test('通知偏好真实控制提醒投递，恢复后再次送达', async () => {
    await students[2].api('PUT', '/api/notification-preferences', {
      enabled: true, courseReminders: false, practice: true,
    });
    assert.equal((await students[2].api('GET', '/api/notification-preferences')).courseReminders, false);
    const muted = await teacher.api('POST', '/api/data/reminders', {
      course_id: courseId, title: marker('偏好关闭提醒'), detail: '该学生已关闭课程提醒',
      schedule: new Date(Date.now() + 86400000).toISOString(), enabled: true,
      recipient_mode: 'course_students', recipient_ids_json: [], recurrence: '',
    }, 201);
    await run(`UPDATE notification_jobs SET run_at = ? WHERE reminder_id = ? AND status = 'pending'`,
      new Date(Date.now() - 60000).toISOString(), muted.id);
    await runDueNotifications();
    const mutedJob = await get('SELECT * FROM notification_jobs WHERE reminder_id = ?', muted.id);
    assert.equal(mutedJob.status, 'delivered', JSON.stringify(mutedJob));
    assert.equal((await all('SELECT id FROM notifications WHERE entity_id = ?', muted.id)).length, 2);
    await waitForNotification('student1', (row) => row.event_type === 'reminder.due' && row.entity_id === muted.id);
    await waitForNotification('student2', (row) => row.event_type === 'reminder.due' && row.entity_id === muted.id);
    assert.equal((await students[2].api('GET', '/api/notifications')).items.some((row) => row.entity_id === muted.id), false);
    await students[2].api('PUT', '/api/notification-preferences', {
      enabled: true, courseReminders: true, practice: true,
    });
    const restored = await teacher.api('POST', '/api/data/reminders', {
      course_id: courseId, title: marker('偏好恢复提醒'), detail: '恢复课程提醒后应真实送达',
      schedule: new Date(Date.now() + 86400000).toISOString(), enabled: true,
      recipient_mode: 'course_students', recipient_ids_json: [], recurrence: '',
    }, 201);
    await run(`UPDATE notification_jobs SET run_at = ? WHERE reminder_id = ? AND status = 'pending'`,
      new Date(Date.now() - 60000).toISOString(), restored.id);
    await runDueNotifications();
    await waitForNotification('student3', (row) => row.event_type === 'reminder.due' && row.entity_id === restored.id);
  });

  await t.test('AI 对话记录持久化，管理员治理读取真实账号与审计', async () => {
    for (let index = 0; index < 3; index += 1) {
      const answer = await students[index].api('POST', '/api/ai/chat', {
        purpose: 'qa', messages: [{ role: 'user', content: marker(`学生${index + 1}的AI问题`) }],
      });
      assert.ok(answer.sessionId);
      assert.ok(answer.content);
    }
    const bootstrap = await students[0].api('GET', '/api/bootstrap');
    assert.ok(bootstrap.chat_logs.some((row) => row.kind === 'qa' && row.content === marker('学生1的AI问题')));
    const users = await admin.api('GET', '/api/admin/users');
    assert.ok(users.users.some((row) => row.email === teacherEmail));
    for (const email of studentEmails) assert.ok(users.users.some((row) => row.email === email));
    const overview = await admin.api('GET', '/api/admin/overview');
    assert.ok(overview);
    const tables = await admin.api('GET', '/api/admin/tables');
    assert.ok(tables.tables.some((row) => row.name === 'audit_logs'));
    const ops = await admin.api('GET', '/api/admin/ops');
    assert.ok(ops.notifications.streams.connections >= 5);
    const learningStatus = await teacher.api('GET', `/api/courses/${courseId}/sessions/${sessionId}/learning-status`);
    assert.equal(learningStatus.items.length, 3);
  });

  await t.test('撤下课程素材后学生不能再播放，但历史提交仍可读取', async () => {
    await teacher.api('POST', `/api/media/${mediaId}/unpublish`, {});
    await students[0].api('GET', `/api/media/${mediaId}/playback`, undefined, 404);
    const mine = await students[0].api('GET', `/api/fieldwork-routes/${routeId}/my-submissions`);
    assert.equal(mine.items.length, 1);
  });

  await t.test('教师移除成员后原会话立即失去课程、素材、作业与成绩权限', async () => {
    const studentId = (await get('SELECT id FROM users WHERE email = ?', studentEmails[2])).id;
    await teacher.api('DELETE', `/api/courses/${courseId}/members/${studentId}`);
    await waitForNotification('student3', (row) => row.event_type === 'course_member.removed' && row.course_id === courseId);
    assert.equal((await students[2].api('GET', '/api/bootstrap')).courses.some((row) => row.id === courseId), false);
    await students[2].api('GET', `/api/courses/${courseId}/media`, undefined, 403);
    await students[2].api('POST', '/api/submissions', { assignmentId, content: '移除后不得提交' }, 403);
    await students[2].api('GET', `/api/me/exams/${examId}/result`, undefined, 404);
    assert.equal(students[2].child.exitCode, null);
  });

  t.diagnostic(`五进程 PID：${JSON.stringify(pids)}`);
  t.diagnostic(`真实通知事件数：${notifications.length}`);
});
