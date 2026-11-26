import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { config } from '../server/config.mjs';

const schema = 'xszj_admin_security_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA ${schema}`);

// Import the application pool only after selecting the disposable schema.
config.dbSchema = schema;
config.nodeEnv = 'test';
process.env.NODE_ENV = 'test';

const { closeDb, get, migrate, run } = await import('../server/db.mjs');
const {
  adminCreateRow, adminDeleteRow, adminExecuteSql, adminUpdateRow,
} = await import('../server/services/admin.mjs');

test.after(async () => {
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await setup.end();
});

await migrate();
assert.equal((await get('SELECT current_schema() AS name')).name, schema, '应用池必须进入随机隔离 schema');

const suffix = randomUUID().replaceAll('-', '');
const tenantA = 'tenant-a-' + suffix;
const tenantB = 'tenant-b-' + suffix;
const id = (name) => `${name}-${suffix}`;
const adminA = { id: id('admin-a'), tenantId: tenantA, accountType: 'admin', roles: ['admin'] };
const adminB = { id: id('admin-b'), tenantId: tenantB, accountType: 'admin', roles: ['admin'] };
const studentA = id('student-a');
const courseId = id('course');
const sessionId = id('session');
const attendanceId = id('attendance');
const examId = id('exam');
const chapterId = id('chapter');
const routeId = id('route');
const routeVersionId = id('route-version');
const pointId = id('point');

await run('INSERT INTO tenants(id, name, slug, is_demo) VALUES (?, ?, ?, 0), (?, ?, ?, 0)',
  tenantA, '隔离租户 A', tenantA, tenantB, '隔离租户 B', tenantB);
await run(`INSERT INTO users(id, tenant_id, email, name, account_type) VALUES
  (?, ?, ?, ?, 'admin'), (?, ?, ?, ?, 'student'), (?, ?, ?, ?, 'admin')`,
  adminA.id, tenantA, `${adminA.id}@example.test`, '管理员 A',
  studentA, tenantA, `${studentA}@example.test`, '学生 A',
  adminB.id, tenantB, `${adminB.id}@example.test`, '管理员 B');
await run('INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, ?)', courseId, tenantA, adminA.id, '隔离课程');
await run(`INSERT INTO knowledge_notes(id, tenant_id, title, content_md, created_by) VALUES
  (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)`,
  id('note-a'), tenantA, 'tenant-a-private', 'A 内容', adminA.id,
  id('note-b'), tenantB, 'tenant-b-private', 'B 内容', adminB.id);
await run(`INSERT INTO materials(id, tenant_id, owner_id, title, content) VALUES (?, ?, ?, ?, ?)`,
  id('material'), tenantA, adminA.id, '隔离资料', '资料内容');
await run(`INSERT INTO course_sessions(id, tenant_id, course_id, starts_at, ends_at) VALUES
  (?, ?, ?, '2026-11-01T08:00:00.000Z', '2026-11-01T09:00:00.000Z')`, sessionId, tenantA, courseId);
await run(`INSERT INTO attendance(id, tenant_id, course_id, date, class_name) VALUES (?, ?, ?, '2026-11-01', '隔离班级')`,
  attendanceId, tenantA, courseId);
await run(`INSERT INTO attendance_records(id, tenant_id, attendance_id, course_id, user_id, status) VALUES (?, ?, ?, ?, ?, 'present')`,
  id('attendance-record'), tenantA, attendanceId, courseId, studentA);
await run(`INSERT INTO exams(id, tenant_id, course_id, label) VALUES (?, ?, ?, '隔离考试')`, examId, tenantA, courseId);
await run(`INSERT INTO exam_roster(id, tenant_id, exam_id, student_user_id) VALUES (?, ?, ?, ?)`,
  id('roster'), tenantA, examId, studentA);
await run(`INSERT INTO exam_scores(id, tenant_id, exam_id, student_user_id) VALUES (?, ?, ?, ?)`,
  id('score'), tenantA, examId, studentA);
await run(`INSERT INTO remedial_tasks(id, tenant_id, course_id, course_session_id, attendance_record_id, student_user_id, created_by)
  VALUES (?, ?, ?, ?, ?, ?, ?)`, id('remedial'), tenantA, courseId, sessionId, id('attendance-record'), studentA, adminA.id);
await run(`INSERT INTO files(id, tenant_id, owner_id, name, storage_key) VALUES (?, ?, ?, ?, ?)`,
  id('file'), tenantA, adminA.id, '受保护文件', 'isolated/file.txt');
await run(`INSERT INTO course_chapters(id, tenant_id, course_id, code, title, created_by) VALUES (?, ?, ?, 'chapter-1', '隔离章节', ?)`,
  chapterId, tenantA, courseId, adminA.id);
await run(`INSERT INTO fieldwork_routes(id, tenant_id, course_id, chapter_id, owner_user_id) VALUES (?, ?, ?, ?, ?)`,
  routeId, tenantA, courseId, chapterId, adminA.id);
await run(`INSERT INTO fieldwork_route_versions(id, tenant_id, route_id, course_id, version_no, title, created_by)
  VALUES (?, ?, ?, ?, 1, '隔离路线版本', ?)`, routeVersionId, tenantA, routeId, courseId, adminA.id);
await run(`INSERT INTO fieldwork_points(id, tenant_id, route_version_id, name, marker_x, marker_y, prompt, sort_order)
  VALUES (?, ?, ?, '隔离点', 0.5, 0.5, '请观察', 0)`, pointId, tenantA, routeVersionId);
await run(`INSERT INTO fieldwork_submissions(id, tenant_id, route_version_id, point_id, student_user_id, content, idempotency_key)
  VALUES (?, ?, ?, ?, ?, '学生提交', ?)`, id('fieldwork-submission'), tenantA, routeVersionId, pointId, studentA, id('fieldwork-idempotency'));
await run(`INSERT INTO assignments(id, tenant_id, course_id, title) VALUES (?, ?, ?, '隔离作业')`, id('assignment'), tenantA, courseId);
await run(`INSERT INTO submissions(id, tenant_id, assignment_id, user_id, content) VALUES (?, ?, ?, ?, '原始提交')`,
  id('submission'), tenantA, id('assignment'), studentA);
await run('CREATE SEQUENCE admin_security_probe_seq');

function isSqlRejected(error) {
  return error?.status === 403 && error?.code === 'SQL_QUERY_NOT_ALLOWED';
}

function isCrudRejected(error) {
  return error?.status === 403 && error?.code === 'CRUD_TABLE_NOT_WRITABLE';
}

test('管理员 SQL 与 CRUD 在随机隔离 schema 中 fail-closed', async (t) => {
  await t.test('OR、UNION、JOIN、子查询和函数查询均拒绝且不产生副作用', async () => {
    const auditCount = Number((await get('SELECT COUNT(*)::int AS count FROM audit_logs')).count);
    const sequenceBefore = await get('SELECT last_value, is_called FROM admin_security_probe_seq');
    const attacks = [
      { sql: 'SELECT id, title FROM knowledge_notes WHERE tenant_id = ? OR TRUE', params: [tenantA] },
      { sql: 'SELECT id, title FROM knowledge_notes WHERE tenant_id = ? OR 1 = 1', params: [tenantA] },
      { sql: 'SELECT id, title FROM knowledge_notes WHERE tenant_id = ? UNION SELECT id, email FROM users WHERE tenant_id = ?', params: [tenantA, tenantB] },
      { sql: 'SELECT n.id FROM knowledge_notes n JOIN knowledge_notes other ON other.id = n.id WHERE n.tenant_id = ?', params: [tenantA] },
      { sql: 'SELECT row_to_json(n) FROM knowledge_notes n WHERE n.tenant_id = ?', params: [tenantA] },
      { sql: "SELECT nextval('admin_security_probe_seq') AS id FROM knowledge_notes WHERE tenant_id = ?", params: [tenantA] },
      { sql: 'SELECT id FROM knowledge_notes WHERE tenant_id = ? AND pg_sleep(2) IS NULL', params: [tenantA] },
      { sql: 'SELECT id FROM knowledge_notes WHERE tenant_id = ? AND id IN (SELECT id FROM knowledge_notes WHERE tenant_id = ?)', params: [tenantA, tenantB] },
      { sql: 'SELECT lower(title) FROM knowledge_notes WHERE tenant_id = ?', params: [tenantA] },
      { sql: 'SELECT id, email FROM users WHERE tenant_id = ?', params: [tenantA] },
      { sql: 'SELECT missing_column FROM knowledge_notes WHERE tenant_id = ?', params: [tenantA] },
      { sql: 'SELECT id FROM knowledge_notes' },
      { sql: 'SELECT id FROM knowledge_notes WHERE tenant_id = ?', params: [tenantB] },
      { sql: 'SELECT id FROM knowledge_notes WHERE tenant_id LIKE ?', params: [tenantA] },
      { sql: 'SELECT id FROM knowledge_notes WHERE ? = tenant_id', params: [tenantA] },
      { sql: 'SELECT id FROM knowledge_notes WHERE tenant_id::text = ?', params: [tenantA] },
      { sql: 'SELECT id FROM knowledge_notes WHERE tenant_id = ? GROUP BY id', params: [tenantA] },
      { sql: 'SELECT id FROM knowledge_notes WHERE tenant_id = ? FOR UPDATE', params: [tenantA] },
      { sql: 'WITH x AS (SELECT id FROM knowledge_notes) SELECT id FROM x' },
      { sql: 'SELECT id FROM knowledge_notes WHERE tenant_id = ?; SELECT id FROM users', params: [tenantA] },
      { sql: "UPDATE knowledge_notes SET title = 'tampered' WHERE tenant_id = ?", params: [tenantA] },
      { sql: "INSERT INTO knowledge_notes(id, tenant_id, title, content_md, created_by) VALUES ('blocked', ?, 'blocked', '', ?)", params: [tenantA, adminA.id] },
      { sql: 'DELETE FROM knowledge_notes WHERE tenant_id = ?', params: [tenantA] },
    ];
    for (const attack of attacks) {
      await assert.rejects(() => adminExecuteSql(adminA, attack), isSqlRejected, attack.sql);
    }
    const sleepStarted = performance.now();
    await assert.rejects(() => adminExecuteSql(adminA, {
      sql: 'SELECT id FROM knowledge_notes WHERE tenant_id = ? AND pg_sleep(2) IS NULL', params: [tenantA],
    }), isSqlRejected);
    assert.ok(performance.now() - sleepStarted < 1000, 'pg_sleep 必须在执行前被拒绝');
    assert.deepEqual(await get('SELECT last_value, is_called FROM admin_security_probe_seq'), sequenceBefore, 'nextval 不得执行');
    assert.equal(Number((await get('SELECT COUNT(*)::int AS count FROM audit_logs')).count), auditCount, '拒绝请求不得写入审计或执行其他 SQL');
    assert.equal((await get('SELECT title FROM knowledge_notes WHERE id = ?', id('note-a'))).title, 'tenant-a-private');
    assert.equal((await get('SELECT title FROM knowledge_notes WHERE id = ?', id('note-b'))).title, 'tenant-b-private');
  });

  await t.test('合法单表查询保留别名、条件、排序、分页和字符串字面量能力', async () => {
    const result = await adminExecuteSql(adminA, {
      sql: 'SELECT n.id, n.title FROM knowledge_notes AS n WHERE n.tenant_id = ? AND n.title LIKE ? ORDER BY n.id DESC LIMIT ? OFFSET ?',
      params: [tenantA, 'tenant-a-%', 10, 0],
    });
    assert.equal(result.kind, 'select');
    assert.deepEqual(result.rows.map((row) => row.id), [id('note-a')]);
    const literal = await adminExecuteSql(adminA, {
      sql: `SELECT id, title FROM knowledge_notes WHERE tenant_id = '${tenantA}' AND id IN ('${id('note-a')}')`,
    });
    assert.deepEqual(literal.rows.map((row) => row.id), [id('note-a')]);
    const star = await adminExecuteSql(adminA, { sql: 'SELECT * FROM knowledge_notes WHERE tenant_id = ?', params: [tenantA] });
    assert.ok(star.rows.length >= 1);
    assert.ok(star.rows.every((row) => row.tenant_id === tenantA && row.title !== 'tenant-b-private'));
    const material = await adminExecuteSql(adminA, {
      sql: 'SELECT id, title FROM materials WHERE tenant_id = ?', params: [tenantA],
    });
    assert.deepEqual(material.rows.map((row) => row.id), [id('material')]);
    const keywordLiteral = await adminExecuteSql(adminA, {
      sql: 'SELECT id FROM knowledge_notes WHERE tenant_id = ? AND title = ?',
      params: [tenantA, 'OR TRUE JOIN row_to_json(nextval)'],
    });
    assert.deepEqual(keywordLiteral.rows, [], '字符串中的关键字按字面量处理，不得误判为 SQL 语法');
  });

  await t.test('保护表和状态表的通用 CRUD 全部拒绝且行数据不变', async () => {
    const protectedRows = [
      {
        table: 'files', rowId: id('file'), update: { name: 'tampered-file' },
        create: { id: id('blocked-file'), tenant_id: tenantA, owner_id: adminA.id, name: 'blocked', storage_key: 'blocked/file' },
      },
      {
        table: 'exam_scores', rowId: id('score'), update: { score_status: 'scored', score: 99 },
        create: { id: id('blocked-score'), tenant_id: tenantA, exam_id: examId, student_user_id: studentA },
      },
      {
        table: 'remedial_tasks', rowId: id('remedial'), update: { status: 'completed' },
        create: {
          id: id('blocked-remedial'), tenant_id: tenantA, course_id: courseId, course_session_id: sessionId,
          attendance_record_id: id('attendance-record'), student_user_id: studentA, created_by: adminA.id,
        },
      },
      {
        table: 'fieldwork_submissions', rowId: id('fieldwork-submission'), update: { status: 'reviewed' },
        create: {
          id: id('blocked-fieldwork'), tenant_id: tenantA, route_version_id: routeVersionId, point_id: pointId,
          student_user_id: studentA, content: 'blocked', idempotency_key: id('blocked-fieldwork-idempotency'),
        },
      },
      {
        table: 'attendance_records', rowId: id('attendance-record'), update: { status: 'absent' },
        create: {
          id: id('blocked-attendance'), tenant_id: tenantA, attendance_id: attendanceId, user_id: studentA, status: 'absent',
        },
      },
      {
        table: 'submissions', rowId: id('submission'), update: { content: 'tampered-submission' },
        create: { id: id('blocked-submission'), tenant_id: tenantA, assignment_id: id('assignment'), user_id: studentA, content: 'blocked' },
      },
    ];
    const auditCount = Number((await get('SELECT COUNT(*)::int AS count FROM audit_logs')).count);
    for (const item of protectedRows) {
      const before = await get(`SELECT * FROM ${item.table} WHERE id = ?`, item.rowId);
      const countBefore = Number((await get(`SELECT COUNT(*)::int AS count FROM ${item.table}`)).count);
      assert.ok(before, `${item.table} 测试行必须存在`);
      await assert.rejects(() => adminCreateRow(adminA, item.table, item.create), isCrudRejected, item.table);
      await assert.rejects(() => adminUpdateRow(adminA, item.table, { id: item.rowId }, item.update), isCrudRejected, item.table);
      await assert.rejects(() => adminDeleteRow(adminA, item.table, { id: item.rowId }), isCrudRejected, item.table);
      assert.deepEqual(await get(`SELECT * FROM ${item.table} WHERE id = ?`, item.rowId), before, `${item.table} 不得被修改或删除`);
      assert.equal(Number((await get(`SELECT COUNT(*)::int AS count FROM ${item.table}`)).count), countBefore, `${item.table} 不得新增行`);
      assert.equal(await get(`SELECT id FROM ${item.table} WHERE id = ?`, item.create.id), null, '被拒绝的新 ID 不得存在');
    }
    for (const table of ['app_meta', 'password_reset_tokens', 'notification_jobs', 'media_progress']) {
      await assert.rejects(() => adminCreateRow(adminA, table, {}), isCrudRejected, table);
      await assert.rejects(() => adminUpdateRow(adminA, table, { id: 'missing' }, {}), isCrudRejected, table);
      await assert.rejects(() => adminDeleteRow(adminA, table, { id: 'missing' }), isCrudRejected, table);
    }
    assert.equal(Number((await get('SELECT COUNT(*)::int AS count FROM audit_logs')).count), auditCount, 'CRUD 拒绝不得写入审计');
  });

  await t.test('knowledge_notes 通用 CRUD 可用且不能跨租户修改或删除', async () => {
    const title = '管理员合法笔记-' + suffix;
    await adminCreateRow(adminA, 'knowledge_notes', {
      tenant_id: tenantB, title, content_md: '合法内容', created_by: adminA.id,
    });
    const created = await get('SELECT * FROM knowledge_notes WHERE title = ?', title);
    assert.ok(created);
    assert.equal(created.tenant_id, tenantA, '服务端必须强制当前租户');
    await adminUpdateRow(adminA, 'knowledge_notes', { id: created.id }, { title: title + '-updated' });
    const updated = await get('SELECT * FROM knowledge_notes WHERE id = ?', created.id);
    assert.equal(updated.title, title + '-updated');
    assert.equal(updated.tenant_id, tenantA);
    await assert.rejects(() => adminUpdateRow(adminA, 'knowledge_notes', { id: created.id }, { tenant_id: tenantB }),
      (error) => error?.status === 400);
    assert.equal((await get('SELECT tenant_id FROM knowledge_notes WHERE id = ?', created.id)).tenant_id, tenantA);
    await assert.rejects(() => adminUpdateRow(adminB, 'knowledge_notes', { id: created.id }, { title: '跨租户篡改' }),
      (error) => error?.status === 404);
    await assert.rejects(() => adminDeleteRow(adminB, 'knowledge_notes', { id: created.id }), (error) => error?.status === 404);
    assert.equal((await get('SELECT title FROM knowledge_notes WHERE id = ?', created.id)).title, title + '-updated');
    await adminDeleteRow(adminA, 'knowledge_notes', { id: created.id });
    assert.equal(await get('SELECT id FROM knowledge_notes WHERE id = ?', created.id), null);
  });
});
