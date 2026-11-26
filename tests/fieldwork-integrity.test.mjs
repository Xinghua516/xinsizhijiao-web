import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { config } from '../server/config.mjs';

// Migrations and fixtures only ever run in a disposable PostgreSQL schema.
const schema = 'xszj_fieldwork_integrity_' + randomUUID().replaceAll('-', '');
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query('CREATE SCHEMA ' + schema);
config.dbSchema = schema;
config.nodeEnv = 'test';
config.aiProvider = 'demo';
process.env.NODE_ENV = 'test';
process.env.AI_PROVIDER = 'demo';
process.env.SESSION_SECRET = 'fieldwork-integrity-test-secret';

const { closeDb, all, get, migrate, run } = await import('../server/db.mjs');
const { seedDatabase } = await import('../server/seed.mjs');
const { demoUser, publicUser } = await import('../server/auth.mjs');
const {
  createFieldworkRoute, updateFieldworkRoute, publishFieldworkRoute, listFieldworkRoutes,
  getFieldworkSelection, setFieldworkSelection, submitFieldwork, reviewFieldworkSubmission,
} = await import('../server/services/fieldwork.mjs');

let teacher, student, otherStudent, classId, chapterId, mapMediaId;

before(async () => {
  await migrate();
  await seedDatabase({ force: true });
  teacher = await demoUser();
  const cls = await get(`SELECT cl.id FROM classes cl
    JOIN class_members cm ON cm.class_id = cl.id AND cm.tenant_id = cl.tenant_id
    JOIN user_roles ur ON ur.user_id = cm.user_id AND ur.role = 'student'
    WHERE cl.tenant_id = ? AND cl.course_id = 'course-101' ORDER BY cl.id LIMIT 1`, teacher.tenantId);
  classId = cls.id;
  const students = await all(`SELECT u.* FROM users u
    JOIN class_members cm ON cm.user_id = u.id AND cm.class_id = ?
    JOIN user_roles ur ON ur.user_id = u.id AND ur.role = 'student'
    WHERE u.tenant_id = ? ORDER BY cm.student_no, u.id LIMIT 2`, classId, teacher.tenantId);
  assert.equal(students.length, 2);
  student = await publicUser(students[0]);
  otherStudent = await publicUser(students[1]);
  let chapter = await get(`SELECT id FROM course_chapters
    WHERE tenant_id = ? AND course_id = 'course-101' AND status = 'active' ORDER BY sort_order, id LIMIT 1`, teacher.tenantId);
  if (!chapter) {
    chapter = { id: 'fieldwork-integrity-chapter-' + randomUUID() };
    await run(`INSERT INTO course_chapters(id, tenant_id, course_id, code, title, created_by)
      VALUES (?, ?, 'course-101', ?, '研学完整性测试章节', ?)`, chapter.id, teacher.tenantId, chapter.id, teacher.id);
  }
  chapterId = chapter.id;
  const fileId = 'fieldwork-integrity-map-file-' + randomUUID();
  mapMediaId = 'fieldwork-integrity-map-' + randomUUID();
  await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key, entity_type, entity_id, status)
    VALUES (?, ?, ?, 'fieldwork-map.png', 'image/png', 16, ?, '', '', 'ready')`,
  fileId, teacher.tenantId, teacher.id, `${teacher.tenantId}/maps/${fileId}.png`);
  await run(`INSERT INTO media_assets(id, tenant_id, course_id, chapter_id, file_id, kind, title, ingest_status, created_by)
    VALUES (?, ?, 'course-101', ?, ?, 'fieldwork_map', '研学完整性测试地图', 'ready', ?)`,
  mapMediaId, teacher.tenantId, chapterId, fileId, teacher.id);
});

test.after(async () => {
  await closeDb();
  await setup.query('DROP SCHEMA ' + schema + ' CASCADE');
  await setup.end();
});

function routePayload(title, pointNames = ['观察点甲', '观察点乙']) {
  return {
    title, instructions: '隔离 PostgreSQL 研学完整性回归', mapMediaId,
    points: pointNames.map((name, index) => ({
      name, markerX: 0.2 + index * 0.2, markerY: 0.7, locationNote: '测试位置', prompt: '记录观察证据',
    })),
  };
}

async function publishedRoute(title, pointNames) {
  const route = await createFieldworkRoute(teacher, 'course-101', chapterId, routePayload(title, pointNames));
  await publishFieldworkRoute(teacher, route.id, { classIds: [classId] });
  return route;
}

async function attachment(label) {
  const id = 'fieldwork-integrity-attachment-' + randomUUID();
  await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key, entity_type, entity_id, status)
    VALUES (?, ?, ?, ?, 'text/plain', 16, ?, '', '', 'ready')`,
  id, student.tenantId, student.id, `${label}.txt`, `${student.tenantId}/fieldwork/${id}.txt`);
  return id;
}

test('提交仅接受本人在当前路线版本选择的点位，拒绝请求不消耗幂等键', async () => {
  const route = await publishedRoute('选点完整性路线');
  const version = await get('SELECT id FROM fieldwork_route_versions WHERE route_id = ? AND version_no = 1', route.id);
  const [selectedPoint, otherPoint] = route.points;
  const key = 'fieldwork-integrity-selection-key';
  const payload = { content: '本人已选点位的观察', attachmentIds: [] };

  await assert.rejects(() => submitFieldwork(student, selectedPoint.id, payload, key),
    (error) => error.code === 'FIELDWORK_POINT_NOT_SELECTED');
  await setFieldworkSelection(otherStudent, route.id, [otherPoint.id]);
  await assert.rejects(() => submitFieldwork(student, otherPoint.id, payload, key),
    (error) => error.code === 'FIELDWORK_POINT_NOT_SELECTED');
  assert.equal((await get(`SELECT COUNT(*)::int AS count FROM fieldwork_idempotency_keys
    WHERE tenant_id = ? AND student_user_id = ? AND idempotency_key = ?`,
  student.tenantId, student.id, `${student.id}:${key}`)).count, 0);

  await setFieldworkSelection(student, route.id, [selectedPoint.id]);
  const submitted = await submitFieldwork(student, selectedPoint.id, payload, key);
  assert.equal(submitted.status, 'submitted');
  assert.equal(submitted.pointId, selectedPoint.id);
  assert.equal(submitted.routeVersion, 1);
  const row = await get('SELECT student_user_id, point_id, route_version_id FROM fieldwork_submissions WHERE id = ?', submitted.id);
  assert.deepEqual(row, { student_user_id: student.id, point_id: selectedPoint.id, route_version_id: version.id });
});

test('重交保留旧键请求和原始响应，旧键换请求返回 409，新键可重放', async () => {
  const route = await publishedRoute('幂等历史路线', ['历史观察点']);
  const pointId = route.points[0].id;
  await setFieldworkSelection(student, route.id, [pointId]);
  const oldAttachment = await attachment('旧观察附件');
  const newAttachment = await attachment('重交观察附件');
  const oldKey = 'fieldwork-integrity-old-key';
  const newKey = 'fieldwork-integrity-new-key';
  const oldPayload = { content: '初次观察结论', attachmentIds: [oldAttachment] };
  const newPayload = { content: '退回后的补充结论', attachmentIds: [newAttachment] };

  const first = await submitFieldwork(student, pointId, oldPayload, oldKey);
  await reviewFieldworkSubmission(teacher, first.id, { status: 'needs_revision', feedback: '请补充证据' });
  const revised = await submitFieldwork(student, pointId, newPayload, newKey);
  assert.equal(revised.id, first.id);
  assert.ok(Date.parse(revised.submittedAt) > Date.parse(first.submittedAt));

  await setFieldworkSelection(student, route.id, []);
  assert.deepEqual(await submitFieldwork(student, pointId, oldPayload, oldKey), first);
  assert.deepEqual(await submitFieldwork(student, pointId, newPayload, newKey), revised);
  await assert.rejects(() => submitFieldwork(student, pointId, { ...oldPayload, content: '旧键不得复用' }, oldKey),
    (error) => error.code === 'IDEMPOTENCY_KEY_REUSED');

  const history = await all(`SELECT idempotency_key, response_json FROM fieldwork_idempotency_keys
    WHERE tenant_id = ? AND student_user_id = ? AND submission_id = ? ORDER BY idempotency_key`,
  student.tenantId, student.id, first.id);
  assert.equal(history.length, 2);
  assert.deepEqual(history.map((item) => item.response_json).sort((a, b) => a.submittedAt.localeCompare(b.submittedAt)), [first, revised]);
  const row = await get('SELECT content, idempotency_key FROM fieldwork_submissions WHERE id = ?', first.id);
  assert.equal(row.content, newPayload.content);
  assert.equal(row.idempotency_key, `${student.id}:${oldKey}`);
  assert.deepEqual(await all('SELECT file_id FROM fieldwork_submission_files WHERE submission_id = ?', first.id), [{ file_id: newAttachment }]);
});

test('路线 PATCH 返回最新草稿 DTO，学生仍看到旧发布版本和旧选点', async () => {
  const route = await publishedRoute('学生可见的旧发布', ['旧点位甲', '旧点位乙']);
  await setFieldworkSelection(student, route.id, [route.points[0].id]);
  const draft = await updateFieldworkRoute(teacher, route.id, routePayload('教师最新草稿', ['新点位甲', '新点位乙']));

  assert.equal(draft.version, 2);
  assert.equal(draft.draftVersion, 2);
  assert.equal(draft.title, '教师最新草稿');
  assert.deepEqual(draft.points.map((point) => point.name), ['新点位甲', '新点位乙']);
  assert.equal(draft.status, 'published');
  assert.deepEqual(await get('SELECT current_version_no, draft_version_no, status FROM fieldwork_routes WHERE id = ?', route.id), {
    current_version_no: 1, draft_version_no: 2, status: 'published',
  });

  const studentRoute = (await listFieldworkRoutes(student, 'course-101', chapterId)).items.find((item) => item.id === route.id);
  assert.equal(studentRoute.version, 1);
  assert.equal(studentRoute.title, '学生可见的旧发布');
  assert.deepEqual(studentRoute.points.map((point) => point.id), route.points.map((point) => point.id));
  const selection = await getFieldworkSelection(student, route.id);
  assert.equal(selection.routeVersion, 1);
  assert.deepEqual(selection.pointIds, [route.points[0].id]);
});
