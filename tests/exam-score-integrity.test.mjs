import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { config } from '../server/config.mjs';

// Migrations and fixtures run only in a disposable schema on the configured
// PostgreSQL server. The application's main schema is never migrated or seeded.
const schema = 'xszj_exam_integrity_test_' + randomUUID().replaceAll('-', '');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xszj-exam-integrity-'));
const setup = new pg.Client(config.databaseUrl ? { connectionString: config.databaseUrl } : {
  host: config.dbHost, port: config.dbPort, database: config.dbName, user: config.dbUser, password: config.dbPassword,
});
await setup.connect();
await setup.query(`CREATE SCHEMA "${schema}"`);

config.dbSchema = schema;
config.nodeEnv = 'test';
config.aiProvider = 'demo';
config.uploadDir = path.join(tempDir, 'uploads');
config.objectStorageDriver = 'local';
process.env.NODE_ENV = 'test';
process.env.AI_PROVIDER = 'demo';
process.env.SESSION_SECRET = 'exam-score-integrity-test-secret';
process.env.OBJECT_STORAGE_DRIVER = 'local';
fs.mkdirSync(config.uploadDir, { recursive: true });

const { closeDb, all, get, migrate, run } = await import('../server/db.mjs');
const { publicUser } = await import('../server/auth.mjs');
const {
  confirmScoreImport, correctExamScore, createScoreImportBatch, listExamResults,
  publishExamResults, resolveScoreImportBatch,
} = await import('../server/services/exam-scores.mjs');

const tenantId = 'exam-integrity-tenant';
const courseId = 'exam-integrity-course';
const classId = 'exam-integrity-class';
const teacherId = 'exam-integrity-teacher';
const studentIds = ['exam-integrity-student-a', 'exam-integrity-student-b', 'exam-integrity-student-c'];
const studentNumbers = ['EI-001', 'EI-002', 'EI-003'];
let teacher;

before(async () => {
  assert.equal((await get('SELECT current_schema() AS name')).name, schema, '数据库池必须进入隔离 schema');
  const applied = await migrate();
  assert.ok(applied.includes('029_exam_batch_resolution.sql'));
  await run(`INSERT INTO tenants(id, name, slug) VALUES (?, '成绩完整性回归租户', ?)`, tenantId, tenantId);
  await run(`INSERT INTO users(id, tenant_id, email, name, account_type)
    VALUES (?, ?, 'teacher@exam-integrity.test', '成绩回归教师', 'teacher')`, teacherId, tenantId);
  await run('INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, ?)', tenantId, teacherId, 'teacher');
  await run(`INSERT INTO courses(id, tenant_id, owner_id, name) VALUES (?, ?, ?, '成绩完整性回归课程')`,
    courseId, tenantId, teacherId);
  await run(`INSERT INTO classes(id, tenant_id, course_id, name, code) VALUES (?, ?, ?, '成绩回归班', 'EI-CLASS')`,
    classId, tenantId, courseId);
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES (?, ?, ?, 'teacher')`,
    tenantId, courseId, teacherId);
  for (const [index, studentId] of studentIds.entries()) {
    await run(`INSERT INTO users(id, tenant_id, email, name, account_type, student_no)
      VALUES (?, ?, ?, ?, 'student', ?)`, studentId, tenantId, `${studentId}@exam-integrity.test`,
      `成绩回归学生${index + 1}`, studentNumbers[index]);
    await run('INSERT INTO user_roles(tenant_id, user_id, role) VALUES (?, ?, ?)', tenantId, studentId, 'student');
    await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role, student_no)
      VALUES (?, ?, ?, 'student', ?)`, tenantId, courseId, studentId, studentNumbers[index]);
    await run(`INSERT INTO class_members(tenant_id, class_id, course_id, user_id, student_no)
      VALUES (?, ?, ?, ?, ?)`, tenantId, classId, courseId, studentId, studentNumbers[index]);
  }
  teacher = await publicUser(await get('SELECT * FROM users WHERE id = ?', teacherId));
});

test.after(async () => {
  await closeDb();
  await setup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await setup.end();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function createExam(label) {
  const examId = `exam-integrity-${label}-${randomUUID()}`;
  await run(`INSERT INTO exams(id, tenant_id, course_id, class_id, label) VALUES (?, ?, ?, ?, ?)`,
    examId, tenantId, courseId, classId, label);
  return examId;
}

async function createScoreFile(name, content) {
  const id = randomUUID();
  const storageKey = `${tenantId}/scores/${id}.csv`;
  const absolute = path.join(config.uploadDir, ...storageKey.split('/'));
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
  await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key)
    VALUES (?, ?, ?, ?, 'text/csv', ?, ?)`, id, tenantId, teacherId, name, Buffer.byteLength(content), storageKey);
  return id;
}

async function seedScore(examId, studentId, score) {
  await listExamResults(teacher, examId);
  await run(`UPDATE exam_scores SET score_status = 'scored', score = ?, graded_by = ?, updated_at = now()
    WHERE tenant_id = ? AND exam_id = ? AND student_user_id = ?`, score, teacherId, tenantId, examId, studentId);
}

async function auditDetail(action, entityId) {
  const row = await get(`SELECT detail_json FROM audit_logs
    WHERE tenant_id = ? AND action = ? AND entity = 'exam_score_import_batches' AND entity_id = ?`,
  tenantId, action, entityId);
  assert.ok(row, `缺少审计记录：${action}/${entityId}`);
  return JSON.parse(row.detail_json);
}

test('错误预览确认后被正确批次取代，保留审计并成功发布', async () => {
  const examId = await createExam('replacement');
  const badFile = await createScoreFile('bad-preview.csv',
    '学号,成绩,状态\nEI-001,not-a-number,\nEI-002,90,\nEI-003,,缺考\n');
  const bad = await createScoreImportBatch(teacher, examId, badFile);
  assert.equal(bad.status, 'validated');
  assert.equal(bad.invalidCount, 1);
  assert.equal(bad.matchedCount, 2);
  assert.deepEqual(bad.preview[0].errors, ['invalid_score']);
  assert.equal(bad.preview[0].score, null);
  assert.equal((await get('SELECT COUNT(*)::int AS count FROM exam_score_import_rows WHERE batch_id = ?', bad.batchId)).count, 3);

  await assert.rejects(() => confirmScoreImport(teacher, bad.batchId),
    (error) => error.status === 409 && error.code === 'IMPORT_PREVIEW_HAS_ERRORS');
  await assert.rejects(() => publishExamResults(teacher, examId),
    (error) => error.status === 409 && error.code === 'UNRESOLVED_SCORE_BATCH');
  assert.equal((await get('SELECT results_published_at FROM exams WHERE id = ?', examId)).results_published_at, null);

  const goodFile = await createScoreFile('correct-preview.csv',
    '学号,成绩,状态\nEI-001,0,\nEI-002,90,\nEI-003,,免考\n');
  const good = await createScoreImportBatch(teacher, examId, goodFile);
  assert.equal(good.invalidCount, 0);
  assert.equal(good.matchedCount, 3);
  const confirmed = await confirmScoreImport(teacher, good.batchId);
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.importedCount, 3);
  assert.equal((await get('SELECT status FROM exam_score_import_batches WHERE id = ?', bad.batchId)).status, 'superseded');
  assert.equal((await get('SELECT COUNT(*)::int AS count FROM exam_score_import_rows WHERE batch_id = ?', bad.batchId)).count, 3,
    '解析批次必须保留错误行供审计');
  assert.deepEqual(await auditDetail('resolve_import', bad.batchId), {
    examId, resolution: 'superseded', replacedByBatchId: good.batchId,
    reason: '正确成绩批次确认后取代旧错误预览',
  });

  const published = await publishExamResults(teacher, examId);
  assert.equal(published.status, 'published');
  const scores = await all(`SELECT student_user_id, score_status, score::float8 AS score, source_batch_id, published_at
    FROM exam_scores WHERE exam_id = ? ORDER BY student_user_id`, examId);
  assert.deepEqual(scores.map(({ student_user_id, score_status, score, source_batch_id }) => ({
    student_user_id, score_status, score, source_batch_id,
  })), [
    { student_user_id: studentIds[0], score_status: 'scored', score: 0, source_batch_id: good.batchId },
    { student_user_id: studentIds[1], score_status: 'scored', score: 90, source_batch_id: good.batchId },
    { student_user_id: studentIds[2], score_status: 'exempt', score: null, source_batch_id: good.batchId },
  ]);
  assert.ok(scores.every((row) => row.published_at));
});

test('cancelled/superseded 均可显式解析且写入原因审计', async () => {
  for (const resolution of ['cancelled', 'superseded']) {
    const examId = await createExam(`resolve-${resolution}`);
    await seedScore(examId, studentIds[0], 75);
    const fileId = await createScoreFile(`${resolution}-preview.csv`, '学号,成绩\nEI-002,not-a-number\n');
    const batch = await createScoreImportBatch(teacher, examId, fileId);
    await assert.rejects(() => publishExamResults(teacher, examId),
      (error) => error.status === 409 && error.code === 'UNRESOLVED_SCORE_BATCH');
    await assert.rejects(() => resolveScoreImportBatch(teacher, batch.batchId, { resolution: 'failed', reason: '非法状态' }),
      (error) => error.status === 422 && error.code === 'INVALID_BATCH_RESOLUTION');
    await assert.rejects(() => resolveScoreImportBatch(teacher, batch.batchId, { resolution, reason: '' }),
      (error) => error.status === 400 && error.code === 'VALIDATION_ERROR');

    const reason = `${resolution} 孤立错误预览`;
    const resolved = await resolveScoreImportBatch(teacher, batch.batchId, { resolution, reason });
    assert.equal(resolved.status, resolution);
    assert.ok(resolved.resolvedAt);
    assert.deepEqual(await auditDetail('resolve_import', batch.batchId), { examId, resolution, reason });
    assert.equal((await get('SELECT COUNT(*)::int AS count FROM exam_score_import_rows WHERE batch_id = ?', batch.batchId)).count, 1);
    assert.equal((await publishExamResults(teacher, examId)).status, 'published');
  }
});

test('发布忽略已不再影响当前成绩的 validated 错误行', async () => {
  const examId = await createExam('stale-error');
  await listExamResults(teacher, examId);
  const fileId = await createScoreFile('stale-error.csv', '学号,成绩\nEI-001,not-a-number\n');
  const batch = await createScoreImportBatch(teacher, examId, fileId);
  assert.equal(batch.invalidCount, 1);
  await correctExamScore(teacher, examId, studentIds[0], { status: 'scored', score: 82, reason: '错误预览后正式更正' });

  const published = await publishExamResults(teacher, examId);
  assert.equal(published.status, 'published');
  assert.equal((await get('SELECT status FROM exam_score_import_batches WHERE id = ?', batch.batchId)).status, 'validated');
  assert.equal((await get('SELECT score::float8 AS score FROM exam_scores WHERE exam_id = ? AND student_user_id = ?',
    examId, studentIds[0])).score, 82);
});

test('scored 更正拒绝 NULL、空串、布尔、非数字和非有限数，显式 0 成功', async () => {
  const examId = await createExam('correction-validation');
  await listExamResults(teacher, examId);
  for (const score of [null, '', false, '88', 'not-a-number', undefined, NaN, Infinity, -Infinity]) {
    await assert.rejects(() => correctExamScore(teacher, examId, studentIds[0], {
      status: 'scored', score, reason: '非法分数回归',
    }), (error) => error.status === 422 && error.code === 'INVALID_SCORE_VALUE');
    const row = await get(`SELECT score_status, score FROM exam_scores WHERE exam_id = ? AND student_user_id = ?`,
      examId, studentIds[0]);
    assert.deepEqual(row, { score_status: 'not_entered', score: null });
  }
  assert.equal((await get(`SELECT COUNT(*)::int AS count FROM exam_score_corrections corrections
    JOIN exam_scores score ON score.id = corrections.exam_score_id WHERE score.exam_id = ?`, examId)).count, 0);

  const corrected = await correctExamScore(teacher, examId, studentIds[0], {
    status: 'scored', score: 0, reason: '显式零分回归',
  });
  assert.equal(corrected.status, 'scored');
  assert.equal(Number(corrected.score), 0);
  const correction = await get(`SELECT old_status, old_score, new_status, new_score::float8 AS new_score, reason
    FROM exam_score_corrections corrections JOIN exam_scores score ON score.id = corrections.exam_score_id
    WHERE score.exam_id = ?`, examId);
  assert.deepEqual(correction, {
    old_status: 'not_entered', old_score: null, new_status: 'scored', new_score: 0, reason: '显式零分回归',
  });
  assert.equal((await get(`SELECT COUNT(*)::int AS count FROM audit_logs
    WHERE tenant_id = ? AND action = 'correct_score' AND entity_id = ?
    AND detail_json::jsonb->>'examId' = ?`, tenantId, (await get('SELECT id FROM exam_scores WHERE exam_id = ? AND student_user_id = ?',
    examId, studentIds[0])).id, examId)).count, 1);
});

test('学生成绩读取要求当前课程和班级成员关系', async () => {
  const examId = await createExam('membership-revocation');
  await seedScore(examId, studentIds[0], 88);
  await publishExamResults(teacher, examId);
  const student = await publicUser(await get('SELECT * FROM users WHERE id = ?', studentIds[0]));
  assert.equal(Number((await listExamResults(student, examId, { studentOnly: true })).result.score), 88);

  await run('DELETE FROM class_members WHERE tenant_id = ? AND class_id = ? AND user_id = ?', tenantId, classId, student.id);
  await assert.rejects(() => listExamResults(student, examId, { studentOnly: true }),
    error => error.status === 404 && error.code === 'RESULT_NOT_AVAILABLE');
  await run(`INSERT INTO class_members(tenant_id, class_id, course_id, user_id, student_no)
    VALUES (?, ?, ?, ?, ?)`, tenantId, classId, courseId, student.id, studentNumbers[0]);

  await run('DELETE FROM course_members WHERE tenant_id = ? AND course_id = ? AND user_id = ?', tenantId, courseId, student.id);
  await assert.rejects(() => listExamResults(student, examId, { studentOnly: true }),
    error => error.status === 404 && error.code === 'RESULT_NOT_AVAILABLE');
  await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role, student_no)
    VALUES (?, ?, ?, 'student', ?)`, tenantId, courseId, student.id, studentNumbers[0]);
  await run(`INSERT INTO class_members(tenant_id, class_id, course_id, user_id, student_no)
    VALUES (?, ?, ?, ?, ?)`, tenantId, classId, courseId, student.id, studentNumbers[0]);
});

test('absent/exempt 更正继续允许空分数并拒绝布尔或数字分数', async () => {
  const examId = await createExam('status-score-rules');
  await listExamResults(teacher, examId);
  const absent = await correctExamScore(teacher, examId, studentIds[0], { status: 'absent', reason: '缺考规则回归' });
  assert.equal(absent.status, 'absent');
  assert.equal(absent.score, null);
  const exempt = await correctExamScore(teacher, examId, studentIds[0], { status: 'exempt', score: null, reason: '免考规则回归' });
  assert.equal(exempt.status, 'exempt');
  assert.equal(exempt.score, null);
  const absentWithEmpty = await correctExamScore(teacher, examId, studentIds[0], {
    status: 'absent', score: '', reason: '缺考空分数规则回归',
  });
  assert.equal(absentWithEmpty.status, 'absent');
  for (const [status, score] of [['absent', 0], ['exempt', false]]) {
    await assert.rejects(() => correctExamScore(teacher, examId, studentIds[0], { status, score, reason: '非法非 scored 分数' }),
      (error) => error.status === 422 && error.code === 'SCORE_STATUS_MISMATCH');
  }
});
