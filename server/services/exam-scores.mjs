import { createHash } from 'node:crypto';
import { HttpError } from '../auth.mjs';
import { transaction } from '../db.mjs';
import { extractXlsxRows } from '../../scripts/knowledge/office.mjs';
import { config } from '../config.mjs';
import { readFileBuffer } from './files.mjs';
import { canAccessCourse } from './authorization.mjs';
import { notify } from './notifications.mjs';
import {
  all, auditBusiness, assertRole, assertTeacherCourse, cleanText, get, isoTime, newId, run,
} from './learning-common.mjs';

const clean = (value) => String(value ?? '').replace(/^\uFEFF/, '').replace(/\u0000/g, '').trim();
const normalizeHeader = (value) => clean(value).toLowerCase().replace(/[\s*_\-（）()]/g, '');
const aliases = {
  studentNo: new Set(['学号','学号/工号','studentno','studentid','学籍号']),
  name: new Set(['姓名','name','学生姓名']),
  score: new Set(['成绩','分数','score','考试成绩']),
  status: new Set(['状态','考试状态','成绩状态','status']),
};

function csvRows(text) {
  const input = String(text).replace(/^\uFEFF/, '');
  const firstLine = input.split(/\r?\n/, 1)[0] || '';
  const candidates = [',', '\t', ';'];
  const delimiter = candidates.sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows = []; let row = []; let value = ''; let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') { value += '"'; index += 1; }
      else if (character === '"') quoted = false;
      else value += character;
    } else if (character === '"') quoted = true;
    else if (character === delimiter) { row.push(value); value = ''; }
    else if (character === '\n') { row.push(value.replace(/\r$/, '')); rows.push(row); row = []; value = ''; }
    else value += character;
  }
  if (quoted) throw new HttpError(422, 'CSV 包含未闭合引号', 'INVALID_CSV');
  if (value || row.length) { row.push(value.replace(/\r$/, '')); rows.push(row); }
  return rows.filter((item) => item.some((cell) => clean(cell) !== ''));
}

function columnIndexes(header) {
  const columns = {};
  header.forEach((cell, index) => {
    const normalized = normalizeHeader(cell);
    for (const [field, options] of Object.entries(aliases)) if (options.has(normalized) && columns[field] === undefined) columns[field] = index;
  });
  if (columns.studentNo === undefined || columns.score === undefined) throw new HttpError(422, '成绩文件至少需要“学号”和“成绩”列', 'SCORE_FILE_HEADERS_MISSING');
  return columns;
}

async function examForTeacher(user, examId) {
  const exam = await get('SELECT * FROM exams WHERE id = ? AND tenant_id = ?', examId, user.tenantId);
  if (!exam) throw new HttpError(404, '考试不存在', 'EXAM_NOT_FOUND');
  await assertTeacherCourse(user, exam.course_id);
  return exam;
}

async function lockExamForWrite(tenantId, examId) {
  const exam = await get('SELECT * FROM exams WHERE id = ? AND tenant_id = ? FOR UPDATE', examId, tenantId);
  if (!exam) throw new HttpError(404, '考试不存在', 'EXAM_NOT_FOUND');
  return exam;
}

const EXAM_ROSTER_WRITE_CHUNK_SIZE = 500;

async function ensureExamRoster(exam) {
  let roster;
  if (exam.class_id) {
    roster = await all(`SELECT u.id AS student_user_id, u.name AS "studentName",
      COALESCE(NULLIF(cm.student_no,''),u.student_no) AS student_no, cm.class_id FROM class_members cm
      JOIN users u ON u.id = cm.user_id AND u.tenant_id = ? AND u.status = 'active' AND u.account_type = 'student'
      JOIN classes cl ON cl.id = cm.class_id AND cl.tenant_id = u.tenant_id
      WHERE cl.id = ? AND cl.course_id = ?`, exam.tenant_id, exam.class_id, exam.course_id);
  } else if (exam.group_id) {
    roster = await all(`SELECT DISTINCT ON (u.id) u.id AS student_user_id, u.name AS "studentName",
      COALESCE(NULLIF(cm.student_no,''),u.student_no) AS student_no, cl.id AS class_id
      FROM teaching_group_classes tgc JOIN classes cl ON cl.id = tgc.class_id
      JOIN class_members cm ON cm.class_id = cl.id JOIN users u ON u.id = cm.user_id AND u.tenant_id = cl.tenant_id AND u.status = 'active' AND u.account_type = 'student'
      WHERE tgc.group_id = ? AND cl.tenant_id = ? AND cl.course_id = ?
      ORDER BY u.id, cl.id`, exam.group_id, exam.tenant_id, exam.course_id);
  } else {
    roster = await all(`SELECT DISTINCT ON (u.id) u.id AS student_user_id, u.name AS "studentName",
      COALESCE(NULLIF(cm.student_no,''),u.student_no) AS student_no, NULL::text AS class_id
      FROM class_members cm
      JOIN classes cl ON cl.id = cm.class_id AND cl.tenant_id = cm.tenant_id AND cl.course_id = cm.course_id
      JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id AND u.status = 'active' AND u.account_type = 'student'
      WHERE cm.course_id = ?
      ORDER BY u.id, cl.id`, exam.course_id);
  }
  if (roster.some((student) => !String(student.student_no || '').trim())) {
    throw new HttpError(409, '考试名册存在空学号，请先补全学生账号学号', 'EXAM_ROSTER_STUDENT_NO_MISSING');
  }
  if (roster.length) await transaction(async () => {
    for (let offset = 0; offset < roster.length; offset += EXAM_ROSTER_WRITE_CHUNK_SIZE) {
      const chunk = roster.slice(offset, offset + EXAM_ROSTER_WRITE_CHUNK_SIZE).map((student) => ({
        id: newId(), score_id: newId(), student_user_id: student.student_user_id,
        class_id: student.class_id, student_no: student.student_no || '',
      }));
      const payload = JSON.stringify(chunk);
      await run(`INSERT INTO exam_roster(id, tenant_id, exam_id, student_user_id, class_id, student_no)
        SELECT item.id, ?, ?, item.student_user_id, item.class_id, item.student_no
        FROM jsonb_to_recordset(?::jsonb) AS item(
          id text, score_id text, student_user_id text, class_id text, student_no text
        )
        ON CONFLICT (exam_id, student_user_id) DO UPDATE
          SET class_id = excluded.class_id, student_no = excluded.student_no
          WHERE (exam_roster.class_id, exam_roster.student_no) IS DISTINCT FROM (excluded.class_id, excluded.student_no)`,
      exam.tenant_id, exam.id, payload);
      await run(`INSERT INTO exam_scores(id, tenant_id, exam_id, student_user_id, score_status)
        SELECT item.score_id, ?, ?, item.student_user_id, 'not_entered'
        FROM jsonb_to_recordset(?::jsonb) AS item(
          id text, score_id text, student_user_id text, class_id text, student_no text
        )
        ON CONFLICT (exam_id, student_user_id) DO NOTHING`, exam.tenant_id, exam.id, payload);
    }
  });
  const snapshot = await all(`SELECT r.*, u.name AS "studentName" FROM exam_roster r JOIN users u ON u.tenant_id = r.tenant_id
    AND u.id = r.student_user_id AND u.account_type = 'student'
    WHERE r.tenant_id = ? AND r.exam_id = ? ORDER BY r.student_no, r.student_user_id`, exam.tenant_id, exam.id);
  if (!snapshot.length) throw new HttpError(409, '考试范围内没有可用学生名册', 'EXAM_ROSTER_EMPTY');
  if (snapshot.some((student) => !String(student.student_no || '').trim())) {
    throw new HttpError(409, '考试名册快照存在空学号，请先补全学生账号学号', 'EXAM_ROSTER_STUDENT_NO_MISSING');
  }
  return snapshot;
}
async function readRows(user, file, exam) {
  if (file.status !== 'ready' || file.owner_id === null) throw new HttpError(409, '上传文件尚未就绪', 'FILE_NOT_READY');
  if (!['text/csv','application/csv','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(file.mime)
    && !/\.(csv|xlsx)$/i.test(file.name)) throw new HttpError(415, '仅支持 CSV 或 XLSX 成绩文件', 'UNSUPPORTED_SCORE_FILE');
  const { buffer } = await readFileBuffer(user, file.id, 8 * 1024 * 1024);
  if (!buffer.length || buffer.length > 8 * 1024 * 1024) throw new HttpError(413, '成绩文件须在 8MB 以内', 'SCORE_FILE_TOO_LARGE');
  const extension = file.name.toLowerCase().split('.').pop();
  let rows;
  try {
    if (extension === 'xlsx') {
      const sheets = extractXlsxRows(buffer);
      rows = sheets[0]?.rows || [];
    } else rows = csvRows(buffer.toString('utf8'));
  } catch (error) {
    throw new HttpError(422, `无法解析成绩文件：${error.message}`, 'SCORE_FILE_PARSE_ERROR');
  }
  if (!rows.length) throw new HttpError(422, '成绩文件为空', 'SCORE_FILE_EMPTY');
  const headerIndex = rows.findIndex((row) => {
    try { columnIndexes(row); return true; } catch { return false; }
  });
  if (headerIndex < 0) throw new HttpError(422, '找不到有效成绩表头', 'SCORE_FILE_HEADERS_MISSING');
  const columns = columnIndexes(rows[headerIndex]);
  const roster = await ensureExamRoster(exam);
  const byNumber = new Map();
  for (const student of roster) if (student.student_no) byNumber.set(String(student.student_no), student);
  const seen = new Set();
  const result = [];
  const bodyRows = rows.slice(headerIndex + 1);
  if (bodyRows.length > 20000) throw new HttpError(413, '成绩文件不能超过 20,000 行', 'TOO_MANY_SCORE_ROWS');
  const maxScore = Number(exam.max_score || 100);
  for (const [offset, row] of bodyRows.entries()) {
    const studentNo = clean(row[columns.studentNo]);
    const name = columns.name === undefined ? '' : clean(row[columns.name]);
    const rawScore = columns.score === undefined ? '' : clean(row[columns.score]);
    const rawStatus = columns.status === undefined ? '' : clean(row[columns.status]).toLowerCase();
    const errors = [];
    if (!studentNo) errors.push('missing_student_no');
    const duplicateRow = Boolean(studentNo && seen.has(studentNo));
    if (studentNo) seen.add(studentNo);
    if (duplicateRow) errors.push('duplicate_student_no');
    const student = studentNo ? byNumber.get(studentNo) : null;
    if (studentNo && !student) errors.push('student_no_not_in_exam_roster');
    let scoreStatus = 'scored'; let score = null;
    if (['absent','缺考'].includes(rawStatus)) scoreStatus = 'absent';
    else if (['exempt','免考'].includes(rawStatus)) scoreStatus = 'exempt';
    else if (['scored','已考','正常'].includes(rawStatus) || !rawStatus) scoreStatus = 'scored';
    else errors.push('invalid_status');
    if (scoreStatus === 'scored') {
      if (!rawScore) errors.push('missing_score');
      else if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(rawScore) || !Number.isFinite(Number(rawScore))) errors.push('invalid_score');
      else {
        score = Number(rawScore);
        if (score < 0 || score > maxScore) errors.push('score_out_of_range');
      }
    } else if (rawScore !== '') errors.push('score_must_be_empty_for_status');
    if (student && name && student.student_no && name !== '') {
      // Name is display-only; matching is by student number. A mismatch is a warning, not identity evidence.
    }
    result.push({ rowNumber: headerIndex + offset + 2, studentNo, displayName: name, scoreStatus, score,
      matchedStudentUserId: student?.student_user_id || null, errors, duplicateRow });
  }
  const counts = {
    matchedCount: result.filter((row) => row.matchedStudentUserId && !row.errors.length).length,
    unmatchedCount: result.filter((row) => row.errors.includes('student_no_not_in_exam_roster') || row.errors.includes('missing_student_no')).length,
    duplicateCount: result.filter((row) => row.duplicateRow).length,
    invalidCount: result.filter((row) => row.errors.some((item) => !['student_no_not_in_exam_roster','missing_student_no','duplicate_student_no'].includes(item))).length,
  };
  return { rows: result, counts, fileChecksum: createHash('sha256').update(buffer).digest('hex') };
}

function batchDto(row, rows = []) {
  return {
    batchId: row.id, examId: row.exam_id, status: row.status,
    matchedCount: row.matched_count, unmatchedCount: row.unmatched_count,
    duplicateCount: row.duplicate_count, invalidCount: row.invalid_count,
    createdAt: isoTime(row.created_at), confirmedAt: isoTime(row.confirmed_at),
    preview: rows.map((item) => ({
      rowNumber: item.row_number, studentNo: item.student_no, name: item.display_name,
      studentId: item.matched_student_user_id, scoreStatus: item.score_status,
      score: item.score, errors: JSON.parse(item.errors_json || '[]'), duplicate: item.duplicate_row,
    })),
  };
}

async function batchRows(batchId, tenantId) {
  return await all(`SELECT * FROM exam_score_import_rows WHERE tenant_id = ? AND batch_id = ? ORDER BY row_number LIMIT 20000`, tenantId, batchId);
}

const SCORE_IMPORT_INSERT_CHUNK_SIZE = 500;

async function insertScoreImportRows(batchId, tenantId, rows) {
  for (let offset = 0; offset < rows.length; offset += SCORE_IMPORT_INSERT_CHUNK_SIZE) {
    const chunk = rows.slice(offset, offset + SCORE_IMPORT_INSERT_CHUNK_SIZE).map((row) => ({
      id: newId(), row_number: row.rowNumber, student_no: row.studentNo,
      display_name: row.displayName, score_status: row.scoreStatus, score: row.score,
      matched_student_user_id: row.matchedStudentUserId,
      errors_json: JSON.stringify(row.errors), duplicate_row: row.duplicateRow,
    }));
    await run(`INSERT INTO exam_score_import_rows(id, tenant_id, batch_id, row_number,
      student_no, display_name, score_status, score, matched_student_user_id, errors_json, duplicate_row)
      SELECT item.id, ?, ?, item.row_number, item.student_no, item.display_name, item.score_status,
        item.score, item.matched_student_user_id, item.errors_json, item.duplicate_row
      FROM jsonb_to_recordset(?::jsonb) AS item(
        id text, row_number integer, student_no text, display_name text, score_status text,
        score numeric, matched_student_user_id text, errors_json text, duplicate_row boolean
      )`, tenantId, batchId, JSON.stringify(chunk));
  }
}

function assertImportReplay(existing, examId, checksum) {
  if (existing.exam_id !== examId || existing.file_checksum !== checksum) {
    throw new HttpError(409, 'Idempotency-Key 已用于其他考试或成绩文件', 'IDEMPOTENCY_KEY_REUSED');
  }
}

export async function createScoreImportBatch(user, examId, fileId, idempotency = '') {
  const exam = await examForTeacher(user, examId);
  const file = await get('SELECT * FROM files WHERE id = ? AND tenant_id = ?', fileId, user.tenantId);
  if (!file) throw new HttpError(404, '导入文件不存在', 'FILE_NOT_FOUND');
  if (file.owner_id !== user.id && user.accountType !== 'admin') throw new HttpError(403, '只能导入本人上传的文件', 'FORBIDDEN');
  const parsed = await readRows(user, file, exam);
  const fingerprint = createHash('sha256').update(`${examId}:${parsed.fileChecksum}`).digest('hex');
  const rawKey = String(idempotency || fingerprint).trim();
  if (rawKey.length < 8 || rawKey.length > 180) throw new HttpError(400, 'Idempotency-Key 长度无效', 'INVALID_IDEMPOTENCY_KEY');
  const key = `${user.id}:${rawKey}`;
  const existing = await get('SELECT * FROM exam_score_import_batches WHERE tenant_id = ? AND created_by = ? AND idempotency_key = ?', user.tenantId, user.id, key);
  if (existing) {
    assertImportReplay(existing, examId, parsed.fileChecksum);
    return batchDto(existing, await batchRows(existing.id, user.tenantId));
  }
  const batchId = newId();
  try {
    await transaction(async () => {
      await run(`INSERT INTO exam_score_import_batches(id, tenant_id, exam_id, file_id, created_by, idempotency_key,
        file_checksum, status, matched_count, unmatched_count, duplicate_count, invalid_count)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'validated', ?, ?, ?, ?)`, batchId, user.tenantId, examId, fileId, user.id, key,
      parsed.fileChecksum, parsed.counts.matchedCount, parsed.counts.unmatchedCount, parsed.counts.duplicateCount, parsed.counts.invalidCount);
      await insertScoreImportRows(batchId, user.tenantId, parsed.rows);
      await auditBusiness(user, 'create_preview', 'exam_score_import_batches', batchId, { examId, fileId, ...parsed.counts });
    });
  } catch (error) {
    if (error.code === '23505') {
      const raced = await get('SELECT * FROM exam_score_import_batches WHERE tenant_id = ? AND created_by = ? AND idempotency_key = ?', user.tenantId, user.id, key);
      if (raced) {
        assertImportReplay(raced, examId, parsed.fileChecksum);
        return batchDto(raced, await batchRows(raced.id, user.tenantId));
      }
    }
    throw error;
  }
  const batch = await get('SELECT * FROM exam_score_import_batches WHERE id = ?', batchId);
  return batchDto(batch, await batchRows(batchId, user.tenantId));
}

export async function getScoreImportBatch(user, batchId) {
  const batch = await get('SELECT * FROM exam_score_import_batches WHERE id = ? AND tenant_id = ?', batchId, user.tenantId);
  if (!batch) throw new HttpError(404, '成绩导入批次不存在', 'IMPORT_BATCH_NOT_FOUND');
  await examForTeacher(user, batch.exam_id);
  return batchDto(batch, await batchRows(batchId, user.tenantId));
}

export async function confirmScoreImport(user, batchId) {
  const batch = await get('SELECT * FROM exam_score_import_batches WHERE id = ? AND tenant_id = ?', batchId, user.tenantId);
  if (!batch) throw new HttpError(404, '成绩导入批次不存在', 'IMPORT_BATCH_NOT_FOUND');
  await examForTeacher(user, batch.exam_id);
  await transaction(async () => {
    // Every exam score/batch transition takes the exam lock before batch locks.
    const lockedExam = await lockExamForWrite(user.tenantId, batch.exam_id);
    const locked = await get('SELECT * FROM exam_score_import_batches WHERE id = ? AND tenant_id = ? FOR UPDATE', batchId, user.tenantId);
    if (!locked) throw new HttpError(404, '成绩导入批次不存在', 'IMPORT_BATCH_NOT_FOUND');
    if (locked.status === 'confirmed') return;
    if (locked.status !== 'validated') throw new HttpError(409, '导入批次已被其他请求处理', 'IMPORT_BATCH_CONFLICT');
    if (locked.unmatched_count || locked.duplicate_count || locked.invalid_count) {
      throw new HttpError(409, '请先修正无匹配、重复或无效行，再重新上传；正式成绩未写入', 'IMPORT_PREVIEW_HAS_ERRORS');
    }

    const rowStats = await get(`SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE matched_student_user_id IS NULL OR duplicate_row OR jsonb_array_length(errors_json::jsonb) > 0
        OR (score_status = 'scored' AND score IS NULL))::int AS invalid
      FROM exam_score_import_rows WHERE tenant_id = ? AND batch_id = ?`, user.tenantId, batchId);
    if (!rowStats.total || rowStats.invalid) throw new HttpError(409, '导入批次没有完整匹配的成绩行', 'IMPORT_PREVIEW_HAS_ERRORS');

    const missingRoster = await get(`SELECT COUNT(*)::int AS count
      FROM exam_score_import_rows i
      LEFT JOIN exam_roster r ON r.tenant_id = i.tenant_id AND r.exam_id = ? AND r.student_user_id = i.matched_student_user_id
        AND EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = r.tenant_id AND u.id = r.student_user_id AND u.account_type = 'student')
      LEFT JOIN exam_scores s ON s.tenant_id = i.tenant_id AND s.exam_id = ? AND s.student_user_id = i.matched_student_user_id
      WHERE i.tenant_id = ? AND i.batch_id = ? AND (r.student_user_id IS NULL OR s.student_user_id IS NULL)`,
    locked.exam_id, locked.exam_id, user.tenantId, batchId);
    if (missingRoster.count) throw new HttpError(409, '学生已不在考试名册中，请重新生成预览', 'EXAM_ROSTER_CHANGED');

    const conflict = await get(`SELECT s.student_user_id FROM exam_score_import_rows i
      JOIN exam_scores s ON s.tenant_id = i.tenant_id AND s.exam_id = ? AND s.student_user_id = i.matched_student_user_id
      WHERE i.tenant_id = ? AND i.batch_id = ? AND s.score_status <> 'not_entered' LIMIT 1`,
    locked.exam_id, user.tenantId, batchId);
    if (conflict) throw new HttpError(409, '考试已存在正式成绩；请走受审计的更正流程，不能用导入覆盖', 'EXAM_SCORE_ALREADY_EXISTS');

    const imported = await run(`UPDATE exam_scores s SET score_status = i.score_status, score = i.score, graded_by = ?, source_batch_id = ?,
        published_at = CASE WHEN ?::timestamptz IS NULL THEN s.published_at ELSE COALESCE(s.published_at, ?) END,
        updated_at = now()
      FROM exam_score_import_rows i
      WHERE i.tenant_id = ? AND i.batch_id = ? AND i.matched_student_user_id = s.student_user_id
        AND s.tenant_id = i.tenant_id AND s.exam_id = ?`,
    user.id, batchId, lockedExam.results_published_at || null, lockedExam.results_published_at || null, user.tenantId, batchId, locked.exam_id);
    if (imported.changes !== rowStats.total) throw new HttpError(409, '考试名册已变化，请重新生成预览', 'EXAM_ROSTER_CHANGED');

    await run(`UPDATE exam_score_import_batches SET status = 'confirmed', confirmed_by = ?, confirmed_at = now(), updated_at = now()
      WHERE id = ? AND tenant_id = ?`, user.id, batchId, user.tenantId);

    // A clean replacement resolves older erroneous previews atomically with the
    // score write. Keep their rows for review; only the audited status changes.
    const resolution = await run(`UPDATE exam_score_import_batches SET status = 'superseded', updated_at = now()
      WHERE tenant_id = ? AND exam_id = ? AND status = 'validated' AND id <> ?
        AND (unmatched_count > 0 OR duplicate_count > 0 OR invalid_count > 0)
      RETURNING id`, user.tenantId, locked.exam_id, batchId);
    const supersededBatchIds = resolution.rows.map((row) => row.id);
    for (const previousId of supersededBatchIds) {
      await auditBusiness(user, 'resolve_import', 'exam_score_import_batches', previousId, {
        examId: locked.exam_id, resolution: 'superseded', replacedByBatchId: batchId,
        reason: '正确成绩批次确认后取代旧错误预览',
      });
    }
    await auditBusiness(user, 'confirm_import', 'exam_score_import_batches', batchId, {
      examId: locked.exam_id, importedCount: rowStats.total, supersededBatchIds,
    });
  });
  const updated = await get('SELECT * FROM exam_score_import_batches WHERE id = ?', batchId);
  return { batchId, status: updated.status, importedCount: updated.matched_count, confirmedAt: isoTime(updated.confirmed_at) };
}

export async function resolveScoreImportBatch(user, batchId, payload = {}) {
  const batch = await get('SELECT * FROM exam_score_import_batches WHERE id = ? AND tenant_id = ?', batchId, user.tenantId);
  if (!batch) throw new HttpError(404, '成绩导入批次不存在', 'IMPORT_BATCH_NOT_FOUND');
  await examForTeacher(user, batch.exam_id);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new HttpError(422, '批次解析内容无效', 'INVALID_BATCH_RESOLUTION');
  const resolution = String(payload.resolution || payload.status || '').trim();
  if (!['cancelled','superseded'].includes(resolution)) throw new HttpError(422, '批次解析状态无效', 'INVALID_BATCH_RESOLUTION');
  const reason = cleanText(payload.reason, 2000, '批次解析原因', { required: true });
  await transaction(async () => {
    await lockExamForWrite(user.tenantId, batch.exam_id);
    const locked = await get('SELECT * FROM exam_score_import_batches WHERE id = ? AND tenant_id = ? FOR UPDATE', batchId, user.tenantId);
    if (!locked) throw new HttpError(404, '成绩导入批次不存在', 'IMPORT_BATCH_NOT_FOUND');
    if (locked.status === resolution) return;
    if (locked.status !== 'validated') throw new HttpError(409, '仅待确认批次可以解析', 'IMPORT_BATCH_CONFLICT');
    await run(`UPDATE exam_score_import_batches SET status = ?, updated_at = now() WHERE id = ? AND tenant_id = ?`,
      resolution, batchId, user.tenantId);
    await auditBusiness(user, 'resolve_import', 'exam_score_import_batches', batchId, {
      examId: locked.exam_id, resolution, reason,
    });
  });
  const updated = await get('SELECT * FROM exam_score_import_batches WHERE id = ? AND tenant_id = ?', batchId, user.tenantId);
  return { batchId, examId: updated.exam_id, status: updated.status, resolvedAt: isoTime(updated.updated_at) };
}

export async function listExamResults(user, examId, { studentOnly = false } = {}) {
  const exam = await get('SELECT * FROM exams WHERE id = ? AND tenant_id = ?', examId, user.tenantId);
  if (!exam) throw new HttpError(404, '考试不存在', 'EXAM_NOT_FOUND');
  if (studentOnly) {
    if (user.accountType !== 'student' || !exam.results_published_at || !(await canAccessCourse(user, exam.course_id))) {
      throw new HttpError(404, '已发布成绩不存在', 'RESULT_NOT_AVAILABLE');
    }
    if (exam.class_id && !(await get('SELECT 1 FROM class_members WHERE tenant_id = ? AND class_id = ? AND user_id = ?',
      user.tenantId, exam.class_id, user.id))) {
      throw new HttpError(404, '已发布成绩不存在', 'RESULT_NOT_AVAILABLE');
    }
    const row = await get(`SELECT * FROM exam_scores WHERE tenant_id = ? AND exam_id = ? AND student_user_id = ?`, user.tenantId, examId, user.id);
    if (!row) throw new HttpError(404, '考试成绩不存在', 'RESULT_NOT_AVAILABLE');
    return { examId, publishedAt: isoTime(exam.results_published_at), result: {
      status: row.score_status, score: row.score, maxScore: exam.max_score, updatedAt: isoTime(row.updated_at),
    } };
  }
  await assertTeacherCourse(user, exam.course_id);
  const roster = await ensureExamRoster(exam);
  const rows = await all(`SELECT r.student_user_id AS "studentId", r.student_no AS "studentNo", u.name AS "studentName",
    s.score_status AS status, s.score, s.published_at AS "publishedAt", s.updated_at AS "updatedAt"
    FROM exam_roster r JOIN exam_scores s ON s.tenant_id = r.tenant_id AND s.exam_id = r.exam_id AND s.student_user_id = r.student_user_id
    JOIN users u ON u.id = r.student_user_id AND u.tenant_id = r.tenant_id AND u.account_type = 'student'
    WHERE r.tenant_id = ? AND r.exam_id = ? ORDER BY r.student_no, r.student_user_id LIMIT 20000`, user.tenantId, examId);
  return { examId, rosterCount: roster.length, publishedAt: isoTime(exam.results_published_at), items: rows };
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

const EXAM_SCORE_STATUS_LABELS = { scored: '已评分', absent: '缺考', exempt: '免考', not_entered: '未录入' };

export function examResultsCsv(items = []) {
  const rows = [['学号', '姓名', '状态', '分数', '发布时间']];
  for (const item of items) {
    rows.push([item.studentNo, item.studentName, EXAM_SCORE_STATUS_LABELS[item.status] || '状态待确认', item.score ?? '', item.publishedAt || '']);
  }
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

export async function exportExamResultsCsv(user, examId) {
  assertRole(user, ['admin']);
  const result = await listExamResults(user, examId);
  const content = examResultsCsv(result.items);
  await auditBusiness(user, 'export', 'exams', examId, { rows: result.items.length });
  return {
    filename: `exam-${String(examId).replace(/[^a-zA-Z0-9_-]/g, '-')}-results.csv`,
    content,
    rows: result.items.length,
  };
}

export async function publishExamResults(user, examId) {
  const exam = await examForTeacher(user, examId);
  await transaction(async () => {
    await lockExamForWrite(user.tenantId, examId);
    // Counters are preview metadata, not proof that an error still matters.
    // Once a student's current score leaves not_entered (including correction),
    // an old erroneous preview row no longer blocks publication for that student.
    const unresolved = await get(`SELECT b.id, i.row_number FROM exam_score_import_batches b
      JOIN exam_score_import_rows i ON i.tenant_id = b.tenant_id AND i.batch_id = b.id
      JOIN exam_scores score ON score.tenant_id = b.tenant_id AND score.exam_id = b.exam_id
        AND score.student_user_id = i.matched_student_user_id
      WHERE b.tenant_id = ? AND b.exam_id = ? AND b.status = 'validated' AND score.score_status = 'not_entered'
        AND (i.duplicate_row OR jsonb_array_length(i.errors_json::jsonb) > 0)
      LIMIT 1`, user.tenantId, examId);
    if (unresolved) throw new HttpError(409, '考试仍存在影响未录入成绩的未解决错误行', 'UNRESOLVED_SCORE_BATCH');
    const newlyPublished = await all(`SELECT student_user_id FROM exam_scores
      WHERE tenant_id = ? AND exam_id = ? AND published_at IS NULL AND score_status <> 'not_entered'`, user.tenantId, examId);
    await run(`UPDATE exam_scores score SET published_at = COALESCE(score.published_at, now()), updated_at = now()
      FROM users u WHERE u.tenant_id = score.tenant_id AND u.id = score.student_user_id AND u.account_type = 'student'
        AND score.tenant_id = ? AND score.exam_id = ? AND score.score_status <> 'not_entered'`, user.tenantId, examId);
    const published = await get(`SELECT COUNT(*)::int AS count FROM exam_scores score
      JOIN users u ON u.tenant_id = score.tenant_id AND u.id = score.student_user_id AND u.account_type = 'student'
      WHERE score.tenant_id = ? AND score.exam_id = ? AND score.score_status <> 'not_entered'`, user.tenantId, examId);
    if (!published.count) throw new HttpError(409, '没有可发布的考试成绩', 'NO_RESULTS_TO_PUBLISH');
    await run(`UPDATE exams SET results_published_at = COALESCE(results_published_at, now()), updated_at = now() WHERE id = ? AND tenant_id = ?`, examId, user.tenantId);
    for (const recipient of newlyPublished) {
      await notify({
        tenantId: user.tenantId, userId: recipient.student_user_id,
        title: '考试成绩已发布', detail: `《${exam.label}》成绩已发布，请查看本人成绩。`,
        eventType: 'exam.results_published', courseId: exam.course_id,
        entityType: 'exam', entityId: examId, href: `#/s-learning?course=${encodeURIComponent(exam.course_id)}&tab=scores&examId=${encodeURIComponent(examId)}`,
        dedupeKey: `exam-results:${examId}:${recipient.student_user_id}:published`,
      });
    }
    await auditBusiness(user, 'publish_results', 'exams', examId, { publishedCount: published.count });
  });
  return { examId, status: 'published', publishedAt: isoTime((await get('SELECT results_published_at FROM exams WHERE id = ?', examId)).results_published_at) };
}

export async function correctExamScore(user, examId, studentId, payload = {}) {
  const exam = await examForTeacher(user, examId);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new HttpError(422, '成绩更正内容无效', 'INVALID_SCORE_PAYLOAD');
  const scoreStatus = String(payload.status || '');
  if (!['scored','absent','exempt','not_entered'].includes(scoreStatus)) throw new HttpError(422, '成绩状态无效', 'INVALID_SCORE_STATUS');
  const score = scoreStatus === 'scored' ? payload.score : null;
  if (scoreStatus === 'scored' && (typeof score !== 'number' || !Number.isFinite(score))) {
    throw new HttpError(422, 'scored 状态必须填写有限数值分数', 'INVALID_SCORE_VALUE');
  }
  if (scoreStatus === 'scored' && (score < 0 || score > Number(exam.max_score))) throw new HttpError(422, '分数超出考试范围', 'SCORE_OUT_OF_RANGE');
  if (scoreStatus !== 'scored' && payload.score !== undefined && payload.score !== null && payload.score !== '') throw new HttpError(422, '非 scored 状态不得填写分数', 'SCORE_STATUS_MISMATCH');
  const reason = cleanText(payload.reason, 2000, '更正原因', { required: true });
  await ensureExamRoster(exam);
  await transaction(async () => {
    const lockedExam = await lockExamForWrite(user.tenantId, examId);
    const existing = await get(`SELECT score.* FROM exam_scores score JOIN users u ON u.tenant_id = score.tenant_id
      AND u.id = score.student_user_id AND u.account_type = 'student'
      WHERE score.tenant_id = ? AND score.exam_id = ? AND score.student_user_id = ? FOR UPDATE OF score`, user.tenantId, examId, studentId);
    if (!existing) throw new HttpError(404, '学生不在考试名册中', 'EXAM_ROSTER_STUDENT_NOT_FOUND');
    if (existing.score_status === scoreStatus && Number(existing.score) === score) throw new HttpError(409, '新成绩与现有成绩一致', 'NO_SCORE_CHANGE');
    const correctionId = newId();
    await run(`INSERT INTO exam_score_corrections(id, tenant_id, exam_score_id, old_status, old_score, new_status, new_score, reason, corrected_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, correctionId, user.tenantId, existing.id, existing.score_status, existing.score, scoreStatus, score, reason, user.id);
    await run(`UPDATE exam_scores SET score_status = ?, score = ?, graded_by = ?,
      published_at = CASE WHEN ?::timestamptz IS NULL THEN published_at ELSE COALESCE(published_at, ?) END,
      updated_at = now() WHERE id = ? AND tenant_id = ?`,
    scoreStatus, score, user.id, lockedExam.results_published_at || null, lockedExam.results_published_at || null, existing.id, user.tenantId);
    await auditBusiness(user, 'correct_score', 'exam_scores', existing.id, { examId, status: scoreStatus, reason });
    if (lockedExam.results_published_at) {
      await notify({
        tenantId: user.tenantId, userId: studentId,
        title: '考试成绩已更正', detail: `《${exam.label}》成绩已按教师复核结果更正，请查看最新成绩。`,
        eventType: 'exam.score_corrected', courseId: exam.course_id,
        entityType: 'exam', entityId: examId, href: `#/s-learning?course=${encodeURIComponent(exam.course_id)}&tab=scores&examId=${encodeURIComponent(examId)}`,
        dedupeKey: `exam-score:${existing.id}:corrected:${correctionId}`,
      });
    }
  });
  return (await listExamResults(user, examId)).items.find((row) => row.studentId === studentId);
}

export async function examLearningSummary(user, courseId, examId) {
  await assertTeacherCourse(user, courseId);
  const exam = await get('SELECT * FROM exams WHERE id = ? AND tenant_id = ? AND course_id = ?', examId, user.tenantId, courseId);
  if (!exam) throw new HttpError(404, '考试不存在', 'EXAM_NOT_FOUND');
  const roster = await ensureExamRoster(exam);
  if (!roster.length) return { scope: { courseId, examId, studentCount: 0 }, generatedAt: new Date().toISOString(), classSummary: {}, students: [] };
  const cutoff = isoTime(exam.exam_at) || new Date().toISOString();
  const [preclassRows, assignmentRows, assignmentTotal, attendanceRows, attendanceSessions, videoRows, videoMediaCount] = await Promise.all([
    all(`SELECT er.student_user_id,
        COUNT(DISTINCT t.id)::int AS denominator,
        COUNT(DISTINCT t.id) FILTER (WHERE pr.id IS NOT NULL)::int AS completed
      FROM exam_roster er
        JOIN users student ON student.tenant_id = er.tenant_id AND student.id = er.student_user_id AND student.account_type = 'student'
      JOIN preclass_tasks t ON t.tenant_id = er.tenant_id AND t.course_id = ? AND t.is_current = true
        AND t.due_at <= ?::timestamptz
      JOIN course_sessions cs ON cs.tenant_id = t.tenant_id AND cs.id = t.course_session_id
      LEFT JOIN preclass_responses pr ON pr.tenant_id = t.tenant_id AND pr.task_id = t.id
        AND pr.student_user_id = er.student_user_id AND pr.submitted_at <= ?::timestamptz
      WHERE er.tenant_id = ? AND er.exam_id = ? AND (
        (cs.class_id IS NULL AND cs.group_id IS NULL) OR EXISTS (
          SELECT 1 FROM class_members cm JOIN classes cl ON cl.id = cm.class_id AND cl.tenant_id = er.tenant_id
          WHERE cm.user_id = er.student_user_id AND cl.course_id = t.course_id
            AND (cl.id = cs.class_id OR EXISTS (
              SELECT 1 FROM teaching_group_classes tgc WHERE tgc.group_id = cs.group_id AND tgc.class_id = cl.id
            ))
        )
      )
      GROUP BY er.student_user_id`, courseId, cutoff, cutoff, user.tenantId, examId),
    all(`SELECT er.student_user_id,
        COUNT(DISTINCT a.id)::int AS denominator,
        COUNT(DISTINCT s.assignment_id)::int AS submitted
      FROM exam_roster er
        JOIN users student ON student.tenant_id = er.tenant_id AND student.id = er.student_user_id AND student.account_type = 'student'
      LEFT JOIN assignments a ON a.tenant_id = er.tenant_id AND a.course_id = ? AND a.status <> 'draft'
        AND NULLIF(a.due_at, '') IS NOT NULL AND a.due_at::timestamptz <= ?::timestamptz
        AND (a.class_id IS NULL OR EXISTS (
          SELECT 1 FROM class_members cm WHERE cm.class_id = a.class_id AND cm.user_id = er.student_user_id
        ))
      LEFT JOIN submissions s ON s.assignment_id = a.id AND s.user_id = er.student_user_id
        AND s.created_at::timestamptz <= ?::timestamptz
      WHERE er.tenant_id = ? AND er.exam_id = ?
      GROUP BY er.student_user_id`, courseId, cutoff, cutoff, user.tenantId, examId),
    get(`SELECT COUNT(DISTINCT a.id)::int AS count FROM assignments a
      WHERE a.tenant_id = ? AND a.course_id = ? AND a.status <> 'draft'
        AND NULLIF(a.due_at, '') IS NOT NULL AND a.due_at::timestamptz <= ?::timestamptz
        AND EXISTS (SELECT 1 FROM exam_roster er
          JOIN users student ON student.tenant_id = er.tenant_id AND student.id = er.student_user_id AND student.account_type = 'student'
          WHERE er.tenant_id = a.tenant_id AND er.exam_id = ?
          AND (a.class_id IS NULL OR EXISTS (
            SELECT 1 FROM class_members cm WHERE cm.class_id = a.class_id AND cm.user_id = er.student_user_id
          )))`, user.tenantId, courseId, cutoff, examId),
    all(`SELECT er.student_user_id,
        COUNT(*) FILTER (WHERE ar.status <> 'unknown')::int AS denominator,
        COUNT(*) FILTER (WHERE ar.status IN ('present','late'))::int AS attended,
        COUNT(*) FILTER (WHERE ar.status = 'absent')::int AS absences,
        COUNT(*) FILTER (WHERE ar.status = 'leave')::int AS leaves
      FROM exam_roster er
      JOIN users student ON student.tenant_id = er.tenant_id AND student.id = er.student_user_id AND student.account_type = 'student'
      LEFT JOIN attendance_records ar ON ar.tenant_id = er.tenant_id
        AND ar.course_id = ? AND ar.user_id = er.student_user_id AND ar.course_session_id IS NOT NULL
        AND ar.status <> 'unknown' AND EXISTS (
          SELECT 1 FROM course_sessions cs WHERE cs.tenant_id = ar.tenant_id AND cs.id = ar.course_session_id
            AND cs.starts_at::timestamptz <= ?::timestamptz
        )
      WHERE er.tenant_id = ? AND er.exam_id = ?
      GROUP BY er.student_user_id`, courseId, cutoff, user.tenantId, examId),
    get(`SELECT COUNT(DISTINCT ar.course_session_id)::int AS count
      FROM attendance_records ar JOIN exam_roster er ON er.tenant_id = ar.tenant_id
        AND er.exam_id = ? AND er.student_user_id = ar.user_id
      JOIN users student ON student.tenant_id = er.tenant_id AND student.id = er.student_user_id AND student.account_type = 'student'
      JOIN course_sessions cs ON cs.tenant_id = ar.tenant_id AND cs.id = ar.course_session_id
      WHERE ar.tenant_id = ? AND ar.course_id = ? AND ar.status <> 'unknown'
        AND cs.starts_at::timestamptz <= ?::timestamptz`, examId, user.tenantId, courseId, cutoff),
    all(`WITH visible_media AS (
        SELECT DISTINCT er.student_user_id, m.id AS media_id
        FROM exam_roster er
        JOIN users student ON student.tenant_id = er.tenant_id AND student.id = er.student_user_id AND student.account_type = 'student'
        JOIN classes cl ON cl.tenant_id = er.tenant_id AND cl.course_id = ?
          AND (er.class_id IS NULL OR cl.id = er.class_id)
        JOIN class_members cm ON cm.class_id = cl.id AND cm.user_id = er.student_user_id
        JOIN media_publications mp ON mp.tenant_id = er.tenant_id AND mp.class_id = cl.id
          AND mp.published_at <= ?::timestamptz
          AND (mp.available_from IS NULL OR mp.available_from <= ?::timestamptz)
          AND (mp.available_until IS NULL OR mp.available_until > ?::timestamptz)
          AND (mp.unpublished_at IS NULL OR mp.unpublished_at > ?::timestamptz)
        JOIN media_assets m ON m.tenant_id = mp.tenant_id AND m.id = mp.media_id
          AND m.course_id = ? AND m.ingest_status = 'ready'
        WHERE er.tenant_id = ? AND er.exam_id = ?
      ), latest_progress AS (
        SELECT vm.student_user_id, vm.media_id, pe.status
        FROM visible_media vm
        LEFT JOIN LATERAL (
          SELECT e.status FROM media_progress_events e
          WHERE e.tenant_id = ? AND e.user_id = vm.student_user_id AND e.media_id = vm.media_id
            AND e.recorded_at <= ?::timestamptz
          ORDER BY e.recorded_at DESC, e.id DESC LIMIT 1
        ) pe ON true
      )
      SELECT student_user_id, COUNT(*)::int AS denominator,
        COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
        COUNT(*) FILTER (WHERE status IN ('in_progress','completed'))::int AS started
      FROM latest_progress GROUP BY student_user_id`,
      courseId, cutoff, cutoff, cutoff, cutoff, courseId, user.tenantId, examId, user.tenantId, cutoff),
    get(`SELECT COUNT(DISTINCT m.id)::int AS count
      FROM exam_roster er
      JOIN users student ON student.tenant_id = er.tenant_id AND student.id = er.student_user_id AND student.account_type = 'student'
      JOIN classes cl ON cl.tenant_id = er.tenant_id AND cl.course_id = ?
        AND (er.class_id IS NULL OR cl.id = er.class_id)
      JOIN class_members cm ON cm.class_id = cl.id AND cm.user_id = er.student_user_id
      JOIN media_publications mp ON mp.tenant_id = er.tenant_id AND mp.class_id = cl.id
        AND mp.published_at <= ?::timestamptz
        AND (mp.available_from IS NULL OR mp.available_from <= ?::timestamptz)
        AND (mp.available_until IS NULL OR mp.available_until > ?::timestamptz)
        AND (mp.unpublished_at IS NULL OR mp.unpublished_at > ?::timestamptz)
      JOIN media_assets m ON m.tenant_id = mp.tenant_id AND m.id = mp.media_id
        AND m.course_id = ? AND m.ingest_status = 'ready'
      WHERE er.tenant_id = ? AND er.exam_id = ?`, courseId, cutoff, cutoff, cutoff, cutoff, courseId, user.tenantId, examId),
  ]);
  const preclassMap = new Map(preclassRows.map((row) => [row.student_user_id, row]));
  const assignmentMap = new Map(assignmentRows.map((row) => [row.student_user_id, row]));
  const attendanceMap = new Map(attendanceRows.map((row) => [row.student_user_id, row]));
  const videoMap = new Map(videoRows.map((row) => [row.student_user_id, row]));
  const students = roster.map((student) => {
    const p = preclassMap.get(student.student_user_id) || { completed: 0, denominator: 0 };
    const a = assignmentMap.get(student.student_user_id) || { submitted: 0, denominator: 0 };
    const at = attendanceMap.get(student.student_user_id) || { denominator: 0, attended: 0, absences: 0, leaves: 0 };
    const v = videoMap.get(student.student_user_id) || { completed: 0, started: 0, denominator: 0 };
    return {
      studentId: student.student_user_id, studentNo: student.student_no, studentName: student.studentName || '',
      preclass: { completed: p.completed, denominator: p.denominator },
      assignments: { submitted: a.submitted, denominator: a.denominator },
      attendance: { presentOrLate: at.attended, absent: at.absences, leave: at.leaves, denominator: at.denominator },
      video: { completed: v.completed, started: v.started, denominator: v.denominator },
    };
  });
  return {
    scope: { courseId, examId, classId: exam.class_id, groupId: exam.group_id, studentCount: roster.length, asOf: cutoff },
    generatedAt: new Date().toISOString(),
    metricDefinitions: {
      preclass: '仅计入考试截止时点前到期且适用于该生班级/教学组的当前课前任务；完成为截止时点前保存过回答。',
      assignments: '仅计入截止时点前到期的非草稿作业；分母按学生所属班级适用范围计算，提交按首次当前提交时间不晚于截止时点计算。',
      attendance: '仅统计绑定正式课次且状态非 unknown 的记录；未绑定课次的历史记录不纳入，分母是已有有效记录而非排课应到人数。',
      video: '分母是考试截止时点已发布且当时可见的媒体；完成/开始状态来自不可变学习进度事件的截止时点快照。',
    },
    classSummary: {
      studentCount: roster.length,
      attendanceSessions: attendanceSessions.count,
      assignmentCount: assignmentTotal.count,
      videoMediaCount: videoMediaCount.count,
    },
    students,
  };
}