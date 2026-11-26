import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import test from 'node:test';
import pg from 'pg';
import { config, projectRoot } from '../server/config.mjs';

const schema = 'xszj_notification_stream_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA ${schema}`);
config.dbSchema = schema;
config.nodeEnv = 'test';
config.sessionSecret = randomUUID() + randomUUID();

const { afterCommit, all, closeDb, get, migrate, run, transaction } = await import('../server/db.mjs');
const { createSession, requestCourseEnrollment, reviewAccessRequest, sessionUser } = await import('../server/auth.mjs');
const { list, listAfter, markRead, notificationListenerMetrics, notify, startNotificationListener, stopNotificationListener, subscribeNotifications, unreadCount } = await import('../server/services/notifications.mjs');
const { createAnswer, createCourseQuestion, updateAnswer } = await import('../server/services/questions.mjs');

const suffix = randomUUID().replaceAll('-', '');
const id = (name) => `${name}-${suffix}`;
const tenantA = id('tenant-a');
const tenantB = id('tenant-b');
const adminA = { id: id('admin-a'), tenantId: tenantA, accountType: 'admin', name: '管理员甲' };
const adminB = { id: id('admin-b'), tenantId: tenantB, accountType: 'admin', name: '管理员乙' };
const teacherA = { id: id('teacher-a'), tenantId: tenantA, accountType: 'teacher', name: '教师甲' };
const teacherB = { id: id('teacher-b'), tenantId: tenantA, accountType: 'teacher', name: '教师乙' };
const teacherC = { id: id('teacher-c'), tenantId: tenantA, accountType: 'teacher', name: '助教丙' };
const studentA = { id: id('student-a'), tenantId: tenantA, accountType: 'student', name: '隐私学生姓名' };
const studentB = { id: id('student-b'), tenantId: tenantB, accountType: 'student', name: '乙校学生' };
const bulkUser = { id: id('bulk-user'), tenantId: tenantA, accountType: 'student', name: '批量用户' };
const streamUser = { id: id('stream-user'), tenantId: tenantA, accountType: 'teacher', name: '流用户' };
const courseId = id('course');
const enrollmentCourseId = id('enrollment-course');

let child;
let serverUrl = '';
const controllers = new Set();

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
  for (const controller of controllers) controller.abort();
  controllers.clear();
  if (!child || child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
  await exited;
  clearTimeout(timeout);
}

async function cookieFor(userId) {
  const session = await createSession(userId);
  return `xszj_session=${encodeURIComponent(session.token)}`;
}

async function openStream(cookie, { lastEventId, origin = true } = {}) {
  const controller = new AbortController();
  controllers.add(controller);
  const headers = { Cookie: cookie };
  if (lastEventId !== undefined) headers['Last-Event-ID'] = String(lastEventId);
  if (origin) headers.Origin = serverUrl;
  const response = await fetch(serverUrl + '/api/notifications/stream', { headers, signal: controller.signal });
  return { response, controller };
}

async function readNotificationEvents(response, count, timeoutMs = 7000) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const events = [];
  const deadline = Date.now() + timeoutMs;
  try {
    while (events.length < count) {
      if (Date.now() > deadline) throw new Error('读取 SSE 通知超时：' + buffer);
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (!block.includes('event: notification')) continue;
        const data = block.split('\n').find((line) => line.startsWith('data: '));
        const eventId = block.split('\n').find((line) => line.startsWith('id: '));
        if (data) events.push({ id: Number(eventId?.slice(4)), row: JSON.parse(data.slice(6)) });
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return events;
}

async function closeStream(stream) {
  stream.controller.abort();
  controllers.delete(stream.controller);
  await stream.response.body?.cancel().catch(() => {});
}

function waitForNotification(observer, predicate, timeoutMs = 7000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      observer.off('notification', onNotification);
      reject(new Error('等待 PostgreSQL 通知超时'));
    }, timeoutMs);
    const onNotification = (message) => {
      if (message.channel !== 'xszj_notifications' || !predicate(message.payload)) return;
      clearTimeout(timer);
      observer.off('notification', onNotification);
      resolve(message);
    };
    observer.on('notification', onNotification);
  });
}

test.after(async () => {
  await stopServer();
  await stopNotificationListener();
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await setup.end();
});

await migrate();
await run('INSERT INTO tenants(id, name, slug, is_demo) VALUES (?, ?, ?, 0), (?, ?, ?, 0), (?, ?, ?, 1)',
  tenantA, '隔离租户甲', tenantA, tenantB, '隔离租户乙', tenantB, 'demo', '隔离演示占位', 'demo');
await run(`INSERT INTO users(id, tenant_id, email, name, account_type) VALUES
  (?, ?, ?, ?, 'admin'), (?, ?, ?, ?, 'admin'),
  (?, ?, ?, ?, 'teacher'), (?, ?, ?, ?, 'teacher'), (?, ?, ?, ?, 'teacher'),
  (?, ?, ?, ?, 'student'), (?, ?, ?, ?, 'student'),
  (?, ?, ?, ?, 'student'), (?, ?, ?, ?, 'teacher')`,
  adminA.id, tenantA, `${adminA.id}@example.test`, adminA.name,
  adminB.id, tenantB, `${adminB.id}@example.test`, adminB.name,
  teacherA.id, tenantA, `${teacherA.id}@example.test`, teacherA.name,
  teacherB.id, tenantA, `${teacherB.id}@example.test`, teacherB.name,
  teacherC.id, tenantA, `${teacherC.id}@example.test`, teacherC.name,
  studentA.id, tenantA, `${studentA.id}@example.test`, studentA.name,
  studentB.id, tenantB, `${studentB.id}@example.test`, studentB.name,
  bulkUser.id, tenantA, `${bulkUser.id}@example.test`, bulkUser.name,
  streamUser.id, tenantA, `${streamUser.id}@example.test`, streamUser.name);
await run("UPDATE users SET student_no = '20260001' WHERE id = ? AND tenant_id = ?", studentA.id, tenantA);
await run('INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?), (?, ?, ?, ?)',
  courseId, tenantA, teacherA.id, '隔离课程', enrollmentCourseId, tenantA, teacherA.id, '申请加入课程');
await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES
  (?, ?, ?, 'teacher'), (?, ?, ?, 'teacher'), (?, ?, ?, 'ta'), (?, ?, ?, 'student')`,
  tenantA, courseId, teacherA.id, tenantA, courseId, teacherB.id,
  tenantA, courseId, teacherC.id, tenantA, courseId, studentA.id);
await startServer();

test('031 扩展既有通知表并提供 identity 序号与租户未读索引', async () => {
  const column = await get(`SELECT data_type, is_identity, identity_generation FROM information_schema.columns
    WHERE table_schema = ? AND table_name = 'notifications' AND column_name = 'seq'`, schema);
  assert.equal(column.data_type, 'bigint');
  assert.equal(column.is_identity, 'YES');
  assert.equal(column.identity_generation, 'BY DEFAULT');
  for (const name of ['event_type', 'course_id', 'entity_type', 'entity_id', 'href']) {
    assert.ok(await get(`SELECT 1 FROM information_schema.columns WHERE table_schema = ? AND table_name = 'notifications' AND column_name = ?`, schema, name));
  }
  const indexes = await all(`SELECT indexname FROM pg_indexes WHERE schemaname = ? AND tablename = 'notifications'`, schema);
  const names = indexes.map((row) => row.indexname);
  assert.ok(names.includes('idx_notifications_tenant_user_seq'));
  assert.ok(names.includes('idx_notifications_tenant_user_unread'));
  assert.equal((await get(`SELECT to_regclass('notification_messages') AS name`)).name, null);
});

test('031 为既有通知回填连续 seq，并保证后续 identity 从最大值继续', async () => {
  const legacySchema = 'xszj_notification_legacy_' + randomUUID().replaceAll('-', '');
  await setup.query(`CREATE SCHEMA ${legacySchema}`);
  try {
    await setup.query(`SET search_path TO ${legacySchema}`);
    await setup.query(readFileSync(new URL('../server/migrations/001_initial.sql', import.meta.url), 'utf8'));
    await setup.query("INSERT INTO tenants(id, name, slug) VALUES ('legacy', '旧租户', 'legacy')");
    await setup.query("INSERT INTO users(id, tenant_id, email, name) VALUES ('legacy-user', 'legacy', 'legacy@example.test', '旧用户')");
    await setup.query("INSERT INTO notifications(id, tenant_id, user_id, title) VALUES ('legacy-notice', 'legacy', 'legacy-user', '旧通知')");
    await setup.query(readFileSync(new URL('../server/migrations/031_notification_stream.sql', import.meta.url), 'utf8'));
    const legacy = await setup.query("SELECT seq, event_type, entity_type, entity_id, href FROM notifications WHERE id = 'legacy-notice'");
    assert.deepEqual(legacy.rows, [{ seq: 1, event_type: 'general', entity_type: '', entity_id: '', href: '' }]);
    const next = await setup.query("INSERT INTO notifications(id, tenant_id, user_id, title) VALUES ('next-notice', 'legacy', 'legacy-user', '新通知') RETURNING seq");
    assert.equal(next.rows[0].seq, 2);
  } finally {
    await setup.query('RESET search_path');
    await setup.query(`DROP SCHEMA IF EXISTS ${legacySchema} CASCADE`);
  }
});

test('事务回滚不发布，提交后发布且 dedupe 只返回一次新插入', async () => {
  const published = [];
  const unsubscribe = subscribeNotifications(tenantA, bulkUser.id, (row) => published.push(row));
  try {
    await assert.rejects(transaction(async () => {
      await notify({ tenantId: tenantA, userId: bulkUser.id, title: '回滚通知', dedupeKey: 'rollback-probe' });
      throw new Error('rollback');
    }), /rollback/);
    await assert.rejects(transaction(async () => {
      await transaction(async () => {
        await notify({ tenantId: tenantA, userId: bulkUser.id, title: '保存点回滚', dedupeKey: 'savepoint-probe' });
        throw new Error('savepoint rollback');
      });
    }), /savepoint rollback/);
    assert.deepEqual(published, []);
    assert.equal(await get('SELECT id FROM notifications WHERE dedupe_key IN (?, ?)', 'rollback-probe', 'savepoint-probe'), null);

    let optionCallback = false;
    await transaction(async () => {
      afterCommit(() => published.push({ option: true }));
    }, { afterCommit: () => { optionCallback = true; } });
    assert.equal(optionCallback, true);
    assert.equal(published.at(-1).option, true);

    const first = await notify({ tenantId: tenantA, userId: bulkUser.id, title: '去重通知', dedupeKey: 'dedupe-probe' });
    const second = await notify({ tenantId: tenantA, userId: bulkUser.id, title: '去重通知', dedupeKey: 'dedupe-probe' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(first.inserted, true);
    assert.equal(second.inserted, false);
    assert.equal(second.notification.id, first.notification.id);
    assert.equal(published.filter((row) => row.id === first.notification.id).length, 1);
  } finally {
    unsubscribe();
  }
});

test('LISTEN/NOTIFY 广播已提交通知并由其他实例转发', async () => {
  const observer = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
    host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
  });
  await observer.connect();
  await observer.query('LISTEN xszj_notifications');
  let unsubscribe = () => {};
  try {
    const pending = waitForNotification(observer, (raw) => {
      try {
        const event = JSON.parse(raw);
        return event.tenantId === tenantA && event.userId === bulkUser.id;
      } catch { return false; }
    });
    const created = await notify({ tenantId: tenantA, userId: bulkUser.id, title: '跨进程广播', dedupeKey: 'listen-notify-probe' });
    const message = await pending;
    const payload = JSON.parse(message.payload);
    assert.equal(payload.tenantId, tenantA);
    assert.equal(payload.userId, bulkUser.id);
    assert.equal(payload.id, created.notification.id);
    assert.equal(payload.seq, created.notification.seq);
    assert.equal(typeof payload.origin, 'string');

    await startNotificationListener();
    const listenerMetrics = notificationListenerMetrics();
    assert.equal(listenerMetrics.status, 'connected');
    assert.equal(listenerMetrics.reconnectAttempt, 0);
    assert.equal(listenerMetrics.channel, 'xszj_notifications');
    assert.ok(Date.parse(listenerMetrics.connectedAt) <= Date.now());
    const external = await get(`INSERT INTO notifications(id, tenant_id, user_id, title)
      VALUES (?, ?, ?, ?) RETURNING *`, id('external-notice'), tenantA, bulkUser.id, '其他实例写入');
    const relayedPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('其他实例通知未转发到本地订阅者')), 7000);
      unsubscribe = subscribeNotifications(tenantA, bulkUser.id, (row) => {
        if (row.id !== external.id) return;
        clearTimeout(timer);
        resolve(row);
      });
    });
    await run('SELECT pg_notify(?, ?)', 'xszj_notifications', JSON.stringify({
      origin: 'external-node', tenantId: tenantA, userId: bulkUser.id, id: external.id, seq: external.seq,
    }));
    assert.deepEqual(await relayedPromise, external);
  } finally {
    unsubscribe();
    await observer.query('UNLISTEN xszj_notifications').catch(() => {});
    await observer.end();
  }
});

test('seq 补发严格递增且按 tenant+user 隔离，未读数可超过 50', async () => {
  const first = await notify({ tenantId: tenantA, userId: bulkUser.id, title: '序号一', dedupeKey: 'seq-one' });
  const otherTenant = await notify({ tenantId: tenantB, userId: studentB.id, title: '乙租户私密', dedupeKey: 'seq-other' });
  const second = await notify({ tenantId: tenantA, userId: bulkUser.id, title: '序号二', dedupeKey: 'seq-two' });
  assert.ok(second.notification.seq > first.notification.seq);
  assert.ok(otherTenant.notification.seq > first.notification.seq);
  const replay = await listAfter(bulkUser, first.notification.seq, 1);
  assert.deepEqual(replay.map((row) => row.id), [second.notification.id]);
  assert.ok(!replay.some((row) => row.tenant_id === tenantB));
  assert.deepEqual(await list({ ...bulkUser, tenantId: tenantB }), []);

  for (let index = 0; index < 55; index += 1) {
    await notify({ tenantId: tenantA, userId: bulkUser.id, title: `批量 ${index}`, dedupeKey: `bulk-${index}` });
  }
  assert.equal((await list(bulkUser)).length, 50);
  assert.ok(await unreadCount(bulkUser) > 50);
  const before = await unreadCount(bulkUser);
  await assert.rejects(markRead({ ...teacherA, tenantId: tenantB }, first.notification.id), (error) => error.status === 404);
  assert.equal(await unreadCount(bulkUser), before);
  await markRead(bulkUser, first.notification.id);
  assert.equal(await unreadCount(bulkUser), before - 1);
});

test('匿名提问通知不泄露作者或内容，问答创建与更新双向通知且幂等', async () => {
  const secret = `匿名秘密内容-${suffix}`;
  const question = await createCourseQuestion(studentA, courseId, { question: secret, anonymous: true, category: '隐私分类' });
  for (const teacher of [teacherA, teacherB, teacherC]) {
    const items = await list(teacher);
    const item = items.find((row) => row.entity_id === question.id);
    assert.ok(item, `${teacher.name} 应收到课程提问通知`);
    assert.equal(item.event_type, 'question.created');
    assert.equal(item.course_id, courseId);
    assert.ok(item.href.includes(question.id));
    const exposed = JSON.stringify([item.title, item.detail, item.href]);
    assert.ok(!exposed.includes(studentA.name));
    assert.ok(!exposed.includes(studentA.id));
    assert.ok(!exposed.includes(secret));
    assert.ok(!exposed.includes('隐私分类'));
  }
  assert.deepEqual(await list(adminA).then((rows) => rows.filter((row) => row.entity_id === question.id)), []);

  const answer = await createAnswer(teacherA, question.id, '第一次答复', id('idempotency-key'));
  const duplicate = await createAnswer(teacherA, question.id, '第一次答复', id('idempotency-key'));
  assert.equal(duplicate.id, answer.id);
  await updateAnswer(teacherB, answer.id, '更新后的答复');
  const studentNotices = (await list(studentA)).filter((row) => row.entity_id === question.id);
  assert.deepEqual(studentNotices.map((row) => row.event_type).sort(), ['question.answer.created', 'question.answer.updated']);
  assert.ok(studentNotices.every((row) => row.href.includes(question.id)));
  assert.equal((await list(studentA)).filter((row) => row.entity_id === question.id).length, 2, '幂等答复不得重复通知');
});

test('选课申请通知管理员，审批结果通知申请人', async () => {
  const request = await requestCourseEnrollment(studentA, enrollmentCourseId, '希望加入课程');
  const adminNotice = (await list(adminA)).find((row) => row.entity_id === request.id);
  assert.ok(adminNotice);
  assert.equal(adminNotice.event_type, 'course_enrollment.requested');
  assert.equal(adminNotice.course_id, enrollmentCourseId);
  assert.ok(adminNotice.href.includes('access-requests'));
  assert.deepEqual((await list(adminB)).filter((row) => row.entity_id === request.id), []);

  await reviewAccessRequest(adminA, request.id, 'approve');
  const result = (await list(studentA)).find((row) => row.entity_id === request.id);
  assert.ok(result);
  assert.equal(result.event_type, 'course_enrollment.approved');
  assert.ok(result.detail.includes('申请加入课程'));
  assert.ok(await get('SELECT user_id FROM course_members WHERE tenant_id = ? AND course_id = ? AND user_id = ?',
    tenantA, enrollmentCourseId, studentA.id));
});

test('HTTP 通用 questions 创建保留原响应形状并通知教师团队', async () => {
  const cookie = await cookieFor(studentA.id);
  const before = (await list(teacherB)).filter((row) => row.event_type === 'question.created').length;
  const response = await fetch(serverUrl + '/api/data/questions', {
    method: 'POST', headers: { Cookie: cookie, Origin: serverUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: '通用入口匿名问题', anonymous: true, course_id: courseId, category: '通用提问' }),
  });
  assert.equal(response.status, 201);
  const row = await response.json();
  assert.equal(row.course_id, courseId);
  assert.equal(row.author_id, studentA.id);
  assert.equal(row.anonymous, true);
  assert.ok(!('courseId' in row), '通用接口必须保留 snake_case 行形状');
  const after = (await list(teacherB)).filter((item) => item.event_type === 'question.created');
  assert.equal(after.length, before + 1);
  const notice = after.find((item) => item.entity_id === row.id);
  assert.ok(notice);
  assert.ok(!notice.detail.includes(studentA.name));
  assert.ok(!notice.detail.includes('通用入口匿名问题'));
});

test('SSE 拒绝未登录和跨源，按 Last-Event-ID 补发且不跨租户', async () => {
  const unauthorized = await fetch(serverUrl + '/api/notifications/stream');
  assert.equal(unauthorized.status, 401);
  assert.match(unauthorized.headers.get('content-type'), /application\/json/);
  const teacherCookie = await cookieFor(teacherB.id);
  const crossOrigin = await fetch(serverUrl + '/api/notifications/stream', { headers: { Cookie: teacherCookie, Origin: 'https://evil.example' } });
  assert.equal(crossOrigin.status, 403);
  const wrongProtocol = await fetch(serverUrl + '/api/notifications/stream', {
    headers: { Cookie: teacherCookie, Origin: serverUrl.replace('http:', 'https:') },
  });
  assert.equal(wrongProtocol.status, 403);

  const old = await notify({ tenantId: tenantA, userId: teacherB.id, title: '补发旧通知', dedupeKey: 'stream-old' });
  const foreign = await notify({ tenantId: tenantB, userId: studentB.id, title: '不得跨租户补发', dedupeKey: 'stream-foreign' });
  const fresh = await notify({ tenantId: tenantA, userId: teacherB.id, title: '补发新通知', dedupeKey: 'stream-fresh' });
  const stream = await openStream(teacherCookie, { lastEventId: old.notification.seq });
  assert.equal(stream.response.status, 200);
  assert.match(stream.response.headers.get('content-type'), /^text\/event-stream/);
  const events = await readNotificationEvents(stream.response, 1);
  assert.equal(events[0].id, fresh.notification.seq);
  assert.equal(events[0].row.id, fresh.notification.id);
  assert.ok(foreign.notification.seq > old.notification.seq);
  assert.ok(!events.some((event) => event.row.tenant_id === tenantB));
  await closeStream(stream);

  const invalid = await fetch(serverUrl + '/api/notifications/stream', { headers: { Cookie: teacherCookie, 'Last-Event-ID': 'not-a-number' } });
  assert.equal(invalid.status, 400);
});

test('SSE 提交后实时推送、限制同用户连接并在会话过期后关闭', async () => {
  const cookie = await cookieFor(streamUser.id);
  const first = await openStream(cookie);
  const second = await openStream(cookie);
  assert.equal(first.response.status, 200);
  assert.equal(second.response.status, 200);
  const crowded = await fetch(serverUrl + '/api/notifications/stream', { headers: { Cookie: cookie, Origin: serverUrl } });
  assert.equal(crowded.status, 503);

  const created = await notify({ tenantId: tenantA, userId: streamUser.id, title: '实时通知', dedupeKey: 'stream-live' });
  const [event] = await readNotificationEvents(first.response, 1);
  assert.equal(event.row.id, created.notification.id);
  await closeStream(first);
  await closeStream(second);

  const expiryCookie = await cookieFor(streamUser.id);
  const expiring = await openStream(expiryCookie);
  assert.equal(expiring.response.status, 200);
  await run("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE token_hash IS NOT NULL AND user_id = ?", streamUser.id);
  let expiryTimer;
  const expiredText = await Promise.race([
    expiring.response.text(),
    new Promise((_, reject) => { expiryTimer = setTimeout(() => reject(new Error('会话过期后通知流未关闭')), 7000); }),
  ]).finally(() => clearTimeout(expiryTimer));
  assert.match(expiredText, /event: session-expired/);
  assert.equal(await sessionUser(decodeURIComponent(expiryCookie.split('=')[1])), null);
  await closeStream(expiring);
});

test('通知 HTTP 接口使用统一服务并保持列表、已读响应形状', async () => {
  const cookie = await cookieFor(bulkUser.id);
  const response = await fetch(serverUrl + '/api/notifications?tenantId=' + encodeURIComponent(tenantB), { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.items.length, 50);
  assert.ok(payload.unreadCount > 50);
  assert.ok(payload.items.every((row) => row.tenant_id === tenantA && row.user_id === bulkUser.id));
  const unread = payload.items.find((row) => !row.read_at);
  const read = await fetch(serverUrl + `/api/notifications/${encodeURIComponent(unread.id)}/read`, {
    method: 'PATCH', headers: { Cookie: cookie, Origin: serverUrl },
  });
  assert.equal(read.status, 200);
  assert.ok((await read.json()).read_at !== null);
  const count = await fetch(serverUrl + '/api/notifications/unread-count', { headers: { Cookie: cookie } });
  assert.equal((await count.json()).unreadCount, payload.unreadCount - 1);
});
