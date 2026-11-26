import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { config } from '../server/config.mjs';

// Migrations and fixtures only ever run in a disposable PostgreSQL schema.
const schema = 'xszj_fieldwork_test_' + randomUUID().replaceAll('-', '');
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
process.env.SESSION_SECRET = 'fieldwork-revision-test-secret';

const { closeDb, all, get, migrate, run } = await import('../server/db.mjs');
const { seedDatabase } = await import('../server/seed.mjs');
const { demoUser, publicUser } = await import('../server/auth.mjs');
const {
  createFieldworkRoute, updateFieldworkRoute, publishFieldworkRoute, listFieldworkRoutes,
  setFieldworkSelection, submitFieldwork, reviewFieldworkSubmission,
} = await import('../server/services/fieldwork.mjs');

let teacher, student, outsider, classId, chapterId, mapMediaId;

before(async () => {
  await migrate();
  await seedDatabase({ force: true });
  teacher = await demoUser();
  const member = await get(`SELECT cm.user_id FROM class_members cm
    JOIN classes cl ON cl.id = cm.class_id AND cl.tenant_id = cm.tenant_id
    JOIN user_roles ur ON ur.user_id = cm.user_id AND ur.role = 'student'
    WHERE cl.tenant_id = ? AND cl.course_id = 'course-101' ORDER BY cl.id, cm.student_no LIMIT 1`, teacher.tenantId);
  student = await publicUser(await get('SELECT * FROM users WHERE id = ?', member.user_id));
  const other = await get(`SELECT u.* FROM users u JOIN user_roles ur ON ur.user_id = u.id AND ur.role = 'student'
    WHERE u.tenant_id = ? AND u.id <> ? AND NOT EXISTS (
      SELECT 1 FROM class_members cm WHERE cm.user_id = u.id AND cm.class_id = (
        SELECT class_id FROM class_members WHERE user_id = ? LIMIT 1
      )
    ) LIMIT 1`, teacher.tenantId, student.id, student.id);
  outsider = await publicUser(other);
  const cls = await get(`SELECT cl.id FROM classes cl JOIN class_members cm ON cm.class_id = cl.id
    WHERE cl.tenant_id = ? AND cl.course_id = 'course-101' AND cm.user_id = ? LIMIT 1`, teacher.tenantId, student.id);
  classId = cls.id;
  let chapter = await get(`SELECT id FROM course_chapters
    WHERE tenant_id = ? AND course_id = 'course-101' AND status = 'active' ORDER BY sort_order, id LIMIT 1`, teacher.tenantId);
  if (!chapter) {
    chapter = { id: 'fieldwork-revision-chapter-' + randomUUID() };
    await run(`INSERT INTO course_chapters(id, tenant_id, course_id, code, title, created_by)
      VALUES (?, ?, 'course-101', ?, '研学回归测试章节', ?)`, chapter.id, teacher.tenantId, chapter.id, teacher.id);
  }
  chapterId = chapter.id;
  const fileId = 'fieldwork-revision-map-file-' + randomUUID();
  mapMediaId = 'fieldwork-revision-map-' + randomUUID();
  await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key, entity_type, entity_id, status)
    VALUES (?, ?, ?, 'fieldwork-map.png', 'image/png', 16, ?, '', '', 'ready')`,
  fileId, teacher.tenantId, teacher.id, `${teacher.tenantId}/maps/${fileId}.png`);
  await run(`INSERT INTO media_assets(id, tenant_id, course_id, chapter_id, file_id, kind, title, ingest_status, created_by)
    VALUES (?, ?, 'course-101', ?, ?, 'fieldwork_map', '研学回归测试地图', 'ready', ?)`,
  mapMediaId, teacher.tenantId, chapterId, fileId, teacher.id);
});

test.after(async () => {
  await closeDb();
  await setup.query('DROP SCHEMA ' + schema + ' CASCADE');
  await setup.end();
});

function routePayload(title, pointName = '观察点') {
  return {
    title, instructions: '隔离 PostgreSQL 研学回归', mapMediaId,
    points: [{ name: pointName, markerX: 0.25, markerY: 0.75, locationNote: '测试位置', prompt: '记录观察证据' }],
  };
}

async function publishedRoute(title) {
  const route = await createFieldworkRoute(teacher, 'course-101', chapterId, routePayload(title));
  await publishFieldworkRoute(teacher, route.id, { classIds: [classId] });
  await setFieldworkSelection(student, route.id, route.points.map((point) => point.id));
  return route;
}

async function attachment(label) {
  const id = 'fieldwork-revision-attachment-' + randomUUID();
  await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key, entity_type, entity_id, status)
    VALUES (?, ?, ?, ?, 'text/plain', 16, ?, '', '', 'ready')`,
  id, student.tenantId, student.id, `${label}.txt`, `${student.tenantId}/fieldwork/${id}.txt`);
  return id;
}

async function submissionRow(id) {
  return await get('SELECT * FROM fieldwork_submissions WHERE id = ? AND tenant_id = ?', id, student.tenantId);
}

async function submissionFiles(id) {
  return await all('SELECT file_id FROM fieldwork_submission_files WHERE submission_id = ? ORDER BY file_id', id);
}

test('教师退回后原学生可受审计重交，更新内容附件和提交时间并保留审核历史', async () => {
  const route = await publishedRoute('退回重交路线');
  const pointId = route.points[0].id;
  const oldAttachment = await attachment('初稿');
  const newAttachment = await attachment('补充证据');
  const first = await submitFieldwork(student, pointId, { content: '初稿观察', attachmentIds: [oldAttachment] }, 'fieldwork-revision-initial-01');
  const firstReplay = await submitFieldwork(student, pointId, { content: '初稿观察', attachmentIds: [oldAttachment] }, 'fieldwork-revision-initial-01');
  assert.deepEqual(firstReplay, first);
  await run("UPDATE fieldwork_submissions SET submitted_at = '2020-01-01T00:00:00Z' WHERE id = ?", first.id);
  await reviewFieldworkSubmission(teacher, first.id, { status: 'needs_revision', feedback: '请补充访谈证据' });

  const revised = await submitFieldwork(student, pointId, { content: '补充访谈后的观察结论', attachmentIds: [newAttachment] }, 'fieldwork-revision-second-01');
  assert.equal(revised.id, first.id);
  assert.equal(revised.status, 'submitted');
  assert.ok(Date.parse(revised.submittedAt) > Date.parse('2020-01-01T00:00:00Z'));
  const row = await submissionRow(first.id);
  assert.equal(row.content, '补充访谈后的观察结论');
  assert.equal(row.status, 'submitted');
  assert.deepEqual((await submissionFiles(first.id)).map((item) => item.file_id), [newAttachment]);
  assert.deepEqual(await all('SELECT status, feedback FROM fieldwork_reviews WHERE submission_id = ?', first.id), [
    { status: 'needs_revision', feedback: '请补充访谈证据' },
  ]);
  assert.equal((await get(`SELECT detail_json::jsonb->>'previousStatus' AS previous FROM audit_logs
    WHERE tenant_id = ? AND action = 'resubmit' AND entity = 'fieldwork_submissions' AND entity_id = ?`,
  teacher.tenantId, first.id)).previous, 'needs_revision');
  await assert.rejects(() => submitFieldwork(outsider, pointId, { content: '非提交学生不能重交', attachmentIds: [] }, 'fieldwork-revision-outsider-01'),
    (error) => error.code === 'ROUTE_NOT_AVAILABLE' || error.code === 'FORBIDDEN');
});

test('相同幂等键重复重交只返回原结果，不改变时间、附件或审计次数', async () => {
  const route = await publishedRoute('重复重交路线');
  const pointId = route.points[0].id;
  const first = await submitFieldwork(student, pointId, { content: '初稿', attachmentIds: [] }, 'fieldwork-revision-repeat-initial');
  await reviewFieldworkSubmission(teacher, first.id, { status: 'needs_revision', feedback: '修改后重交' });
  const revisedAttachment = await attachment('重复重交附件');
  const payload = { content: '修改后的调研结论', attachmentIds: [revisedAttachment] };
  const revised = await submitFieldwork(student, pointId, payload, 'fieldwork-revision-repeat-key');
  const beforeReplay = await submissionRow(first.id);
  const [replayA, replayB] = await Promise.all([
    submitFieldwork(student, pointId, payload, 'fieldwork-revision-repeat-key'),
    submitFieldwork(student, pointId, payload, 'fieldwork-revision-repeat-key'),
  ]);
  assert.deepEqual(replayA, revised);
  assert.deepEqual(replayB, revised);
  const afterReplay = await submissionRow(first.id);
  assert.equal(afterReplay.submitted_at.toISOString(), beforeReplay.submitted_at.toISOString());
  assert.equal(afterReplay.updated_at.toISOString(), beforeReplay.updated_at.toISOString());
  assert.deepEqual(await submissionFiles(first.id), [{ file_id: revisedAttachment }]);
  assert.equal((await get(`SELECT COUNT(*)::int AS count FROM audit_logs
    WHERE tenant_id = ? AND action = 'resubmit' AND entity_id = ?`, teacher.tenantId, first.id)).count, 1);
  await assert.rejects(() => submitFieldwork(student, pointId, { ...payload, content: '同键不同内容' }, 'fieldwork-revision-repeat-key'),
    (error) => error.code === 'IDEMPOTENCY_KEY_REUSED');
});

test('已审核提交不可覆盖，但原请求幂等重放仍可读取原状态', async () => {
  const route = await publishedRoute('已审核保护路线');
  const pointId = route.points[0].id;
  const originalAttachment = await attachment('已审核附件');
  const replacementAttachment = await attachment('禁止覆盖附件');
  const submitted = await submitFieldwork(student, pointId, { content: '待审核结论', attachmentIds: [originalAttachment] }, 'fieldwork-revision-reviewed-key');
  await reviewFieldworkSubmission(teacher, submitted.id, { status: 'reviewed', feedback: '审核通过' });
  const before = await submissionRow(submitted.id);

  await assert.rejects(() => submitFieldwork(student, pointId, { content: '审核后覆盖', attachmentIds: [replacementAttachment] }, 'fieldwork-revision-reviewed-new-key'),
    (error) => error.code === 'SUBMISSION_ALREADY_EXISTS');
  const replay = await submitFieldwork(student, pointId, { content: '待审核结论', attachmentIds: [originalAttachment] }, 'fieldwork-revision-reviewed-key');
  assert.deepEqual(replay, submitted);
  const after = await submissionRow(submitted.id);
  assert.equal(after.content, before.content);
  assert.equal(after.status, 'reviewed');
  assert.equal(after.submitted_at.toISOString(), before.submitted_at.toISOString());
  assert.equal(after.updated_at.toISOString(), before.updated_at.toISOString());
  assert.deepEqual(await submissionFiles(submitted.id), [{ file_id: originalAttachment }]);
});

test('草稿更新保持旧发布，事务内发布失败不会切换版本或写入半成品发布', async () => {
  const route = await publishedRoute('学生仍可见的旧发布');
  const oldPointId = route.points[0].id;
  const draft = await updateFieldworkRoute(teacher, route.id, routePayload('尚未发布的新版本', '新点位'));
  assert.equal(draft.version, 2);
  assert.equal(draft.draftVersion, 2);
  assert.equal(draft.title, '尚未发布的新版本');
  assert.equal(draft.status, 'published');
  const before = await get('SELECT current_version_no, draft_version_no, status FROM fieldwork_routes WHERE id = ?', route.id);
  assert.deepEqual(before, { current_version_no: 1, draft_version_no: 2, status: 'published' });
  const publicationCount = (await get('SELECT COUNT(*)::int AS count FROM fieldwork_publications WHERE route_version_id = ?', route.version_id)).count;
  const publishAuditCount = (await get(`SELECT COUNT(*)::int AS count FROM audit_logs
    WHERE action = 'publish' AND entity = 'fieldwork_routes' AND entity_id = ?`, route.id)).count;
  const studentRoute = (await listFieldworkRoutes(student, 'course-101', chapterId)).items.find((item) => item.id === route.id);
  assert.equal(studentRoute.version, 1);
  assert.equal(studentRoute.title, '学生仍可见的旧发布');
  assert.equal(studentRoute.points[0].id, oldPointId);

  await run(`CREATE FUNCTION fieldwork_test_fail_publish_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.action = 'publish' THEN RAISE EXCEPTION 'intentional fieldwork publish failure'; END IF;
      RETURN NEW;
    END;
    $$`);
  await run(`CREATE TRIGGER fieldwork_test_fail_publish_audit
    BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fieldwork_test_fail_publish_audit()`);
  try {
    await assert.rejects(() => publishFieldworkRoute(teacher, route.id, { classIds: [classId] }), /intentional fieldwork publish failure/);
  } finally {
    await run('DROP TRIGGER fieldwork_test_fail_publish_audit ON audit_logs');
    await run('DROP FUNCTION fieldwork_test_fail_publish_audit()');
  }

  const after = await get('SELECT current_version_no, draft_version_no, status FROM fieldwork_routes WHERE id = ?', route.id);
  assert.deepEqual(after, before);
  assert.equal((await get('SELECT COUNT(*)::int AS count FROM fieldwork_publications WHERE route_version_id = ?', route.version_id)).count, publicationCount);
  assert.equal((await get(`SELECT COUNT(*)::int AS count FROM audit_logs
    WHERE action = 'publish' AND entity = 'fieldwork_routes' AND entity_id = ?`, route.id)).count, publishAuditCount);
  const stillVisible = (await listFieldworkRoutes(student, 'course-101', chapterId)).items.find((item) => item.id === route.id);
  assert.equal(stillVisible.version, 1);
  assert.equal(stillVisible.title, '学生仍可见的旧发布');
});

test('研学创建与编辑使用节点列表映射，避免单元素选择器崩溃', () => {
  const source = readFileSync(new URL('../public/assets/app.learning.fieldwork.js', import.meta.url), 'utf8');
  assert.ok(source.includes("const points=$$('.learning-point-row').map"));
  assert.doesNotMatch(source, /const points=\$\('\.learning-point-row'\)\.map/);
});

test('发布成功在同一事务切换草稿为当前版本并清空草稿指针', async () => {
  const route = await publishedRoute('切换前发布版本');
  const draft = await updateFieldworkRoute(teacher, route.id, routePayload('切换后发布版本', '切换后点位'));
  assert.equal(draft.draftVersion, 2);
  const published = await publishFieldworkRoute(teacher, route.id, { classIds: [classId] });
  assert.equal(published.version, 2);
  assert.equal(published.draftVersion, null);
  assert.equal(published.status, 'published');
  assert.equal(published.title, '切换后发布版本');
  const row = await get('SELECT current_version_no, draft_version_no, status FROM fieldwork_routes WHERE id = ?', route.id);
  assert.deepEqual(row, { current_version_no: 2, draft_version_no: null, status: 'published' });
  const version = await get('SELECT id FROM fieldwork_route_versions WHERE route_id = ? AND version_no = 2', route.id);
  assert.ok(version);
  assert.ok(await get('SELECT id FROM fieldwork_publications WHERE route_version_id = ? AND class_id = ? AND withdrawn_at IS NULL', version.id, classId));
  const studentRoute = (await listFieldworkRoutes(student, 'course-101', chapterId)).items.find((item) => item.id === route.id);
  assert.equal(studentRoute.version, 2);
  assert.equal(studentRoute.title, '切换后发布版本');
  assert.equal(studentRoute.points[0].name, '切换后点位');
});
