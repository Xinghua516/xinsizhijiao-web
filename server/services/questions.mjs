import { createHash } from 'node:crypto';
import { HttpError } from '../auth.mjs';
import { all, get, newId, now, run, transaction } from '../db.mjs';
import { assertRole, assertCourseAccess } from './authorization.mjs';
import { auditBusiness, assertTeacherCourse, cleanText, isoTime } from './learning-common.mjs';
import { notify } from './notifications.mjs';

const QUESTION_LIMIT = 100;

function normalizedQuestionStatus(answerCount) {
  return Number(answerCount) > 0 ? 'answered' : 'open';
}

function questionDto(row, viewer) {
  const answerCount = Number(row.answer_count || 0);
  const authorIsViewer = row.author_id === viewer.id;
  return {
    id: row.id,
    courseId: row.course_id,
    classId: row.class_id,
    author: row.author_id && (!row.anonymous || authorIsViewer)
      ? { studentId: row.author_id, displayName: row.author_name || '' }
      : null,
    question: row.question,
    category: row.category,
    anonymous: Boolean(row.anonymous),
    status: normalizedQuestionStatus(answerCount),
    createdAt: isoTime(row.created_at),
    updatedAt: isoTime(row.updated_at),
    answerCount,
    lastAnsweredAt: isoTime(row.last_answered_at),
  };
}

function answerDto(row) {
  return {
    id: row.id,
    questionId: row.question_id,
    teacher: { teacherId: row.teacher_id, displayName: row.teacher_name || '' },
    content: row.content,
    createdAt: isoTime(row.created_at),
    updatedAt: isoTime(row.updated_at),
    revision: Number(row.revision || 1),
  };
}

async function questionRow(questionId, tenantId) {
  return await get(`SELECT q.*, u.name AS author_name,
      COUNT(a.id)::int AS answer_count, MAX(a.created_at) AS last_answered_at
    FROM questions q
    LEFT JOIN users u ON u.id = q.author_id AND u.tenant_id = q.tenant_id
    LEFT JOIN answers a ON a.question_id = q.id AND a.tenant_id = q.tenant_id
    WHERE q.id = ? AND q.tenant_id = ?
    GROUP BY q.id, u.name`, questionId, tenantId);
}

async function assertCanViewQuestion(user, question) {
  if (user.accountType === 'admin') return;
  if (question.course_id && user.accountType === 'teacher') {
    await assertTeacherCourse(user, question.course_id);
    return;
  }
  if (question.author_id === user.id && user.accountType === 'student') return;
  if (question.course_id && user.accountType === 'student') {
    await assertCourseAccess(user, question.course_id);
    throw new HttpError(403, '学生只能查看本人提问', 'FORBIDDEN');
  }
  throw new HttpError(403, '无权查看该问题', 'FORBIDDEN');
}

async function pagedQuestions(user, { courseId = '', classId = '', status = '', cursor = '', limit = 50, mine = false } = {}) {
  const pageSize = Number(limit || 50);
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > QUESTION_LIMIT) {
    throw new HttpError(400, `limit 必须为 1 到 ${QUESTION_LIMIT}`, 'INVALID_LIMIT');
  }
  const normalizedStatus = String(status || '').trim();
  if (normalizedStatus && !['open', 'answered'].includes(normalizedStatus)) {
    throw new HttpError(400, 'status 必须为 open 或 answered', 'INVALID_QUESTION_STATUS');
  }

  const clauses = ['q.tenant_id = ?'];
  const params = [user.tenantId];
  if (mine) {
    assertRole(user, ['student']);
    clauses.push('q.author_id = ?');
    params.push(user.id);
  } else {
    if (!courseId) throw new HttpError(400, 'courseId 不能为空', 'COURSE_REQUIRED');
    if (user.accountType === 'teacher' || user.accountType === 'admin') {
      await assertTeacherCourse(user, courseId);
      clauses.push('q.course_id = ?');
      params.push(courseId);
    } else if (user.accountType === 'student') {
      await assertCourseAccess(user, courseId);
      clauses.push('q.course_id = ?', 'q.author_id = ?');
      params.push(courseId, user.id);
    } else {
      throw new HttpError(403, '无权查看该课程问题', 'FORBIDDEN');
    }
  }
  if (!mine && classId) {
    const classRow = await get('SELECT id FROM classes WHERE id = ? AND tenant_id = ? AND course_id = ?', classId, user.tenantId, courseId);
    if (!classRow) throw new HttpError(404, '班级不存在', 'CLASS_NOT_FOUND');
    if (user.accountType === 'student' && !await get(`SELECT 1 FROM class_members cm JOIN users u ON u.tenant_id = cm.tenant_id AND u.id = cm.user_id WHERE cm.tenant_id = ? AND cm.class_id = ? AND cm.user_id = ? AND u.account_type = 'student' AND u.status = 'active'`, user.tenantId, classId, user.id)) {
      throw new HttpError(403, '无权查看该班级问题', 'FORBIDDEN');
    }
    clauses.push('q.class_id = ?');
    params.push(classId);
  }
  if (normalizedStatus === 'open') clauses.push(`NOT EXISTS (
    SELECT 1 FROM answers ax WHERE ax.tenant_id = q.tenant_id AND ax.question_id = q.id
  )`);
  if (normalizedStatus === 'answered') clauses.push(`EXISTS (
    SELECT 1 FROM answers ax WHERE ax.tenant_id = q.tenant_id AND ax.question_id = q.id
  )`);

  if (cursor) {
    if (cursor.length > 512) throw new HttpError(400, 'cursor 无效', 'INVALID_CURSOR');
    let decoded;
    try { decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')); } catch { decoded = null; }
    if (!decoded || typeof decoded.createdAt !== 'string' || typeof decoded.id !== 'string'
      || Number.isNaN(new Date(decoded.createdAt).getTime()) || !decoded.id) {
      throw new HttpError(400, 'cursor 无效', 'INVALID_CURSOR');
    }
    clauses.push('(q.created_at < ? OR (q.created_at = ? AND q.id < ?))');
    params.push(decoded.createdAt, decoded.createdAt, decoded.id);
  }

  const rows = await all(`SELECT q.*, u.name AS author_name,
      COUNT(a.id)::int AS answer_count, MAX(a.created_at) AS last_answered_at
    FROM questions q
    LEFT JOIN users u ON u.id = q.author_id AND u.tenant_id = q.tenant_id
    LEFT JOIN answers a ON a.question_id = q.id AND a.tenant_id = q.tenant_id
    WHERE ${clauses.join(' AND ')}
    GROUP BY q.id, u.name
    ORDER BY q.created_at DESC, q.id DESC
    LIMIT ?`, ...params, pageSize + 1);
  const hasMore = rows.length > pageSize;
  const page = rows.slice(0, pageSize);
  const last = page.at(-1);
  return {
    items: page.map((row) => questionDto(row, user)),
    ...(hasMore && last ? { nextCursor: Buffer.from(JSON.stringify({ createdAt: last.created_at, id: last.id })).toString('base64url') } : {}),
  };
}

export async function listCourseQuestions(user, courseId, options = {}) {
  return await pagedQuestions(user, { ...options, courseId });
}

export async function listMyQuestions(user, options = {}) {
  return await pagedQuestions(user, { ...options, mine: true });
}

export async function notifyQuestionTeachers(user, question) {
  if (!question?.course_id) return [];
  const team = await all(`SELECT DISTINCT u.id, u.name FROM users u
    WHERE u.tenant_id = ? AND u.status = 'active' AND u.account_type = 'teacher' AND (
      EXISTS (SELECT 1 FROM courses c WHERE c.id = ? AND c.tenant_id = u.tenant_id AND c.owner_id = u.id)
      OR EXISTS (SELECT 1 FROM course_members cm WHERE cm.course_id = ? AND cm.tenant_id = u.tenant_id
        AND cm.user_id = u.id AND cm.role IN ('teacher', 'ta'))
    )`, user.tenantId, question.course_id, question.course_id);
  const anonymous = Boolean(Number(question.anonymous));
  const detail = anonymous ? '一位学生提交了匿名提问，请及时查看。' : `学生${user.name ? ` ${user.name}` : ''}提交了问题，请及时查看。`;
  const results = [];
  for (const teacher of team) {
    if (teacher.id === user.id) continue;
    results.push(await notify({
      tenantId: user.tenantId, userId: teacher.id,
      title: '课程新增提问', detail, eventType: 'question.created',
      courseId: question.course_id, entityType: 'question', entityId: question.id,
      href: `#/t-preview?course=${encodeURIComponent(question.course_id)}&question=${encodeURIComponent(question.id)}`,
      dedupeKey: `question:${question.id}:created`,
    }));
  }
  return results;
}

async function notifyQuestionAuthor(user, question, answerId, revision, updated) {
  if (!question?.author_id || question.author_id === user.id) return;
  await notify({
    tenantId: user.tenantId, userId: question.author_id,
    title: updated ? '您的提问有新答复' : '教师答复了您的提问',
    detail: `教师${user.name ? ` ${user.name}` : ''}${updated ? '更新了答复' : '提交了答复'}，请前往课程问答查看。`,
    eventType: updated ? 'question.answer.updated' : 'question.answer.created',
    courseId: question.course_id || null, entityType: 'question', entityId: question.id,
    href: `#/s-preview?course=${encodeURIComponent(question.course_id)}&question=${encodeURIComponent(question.id)}`,
    dedupeKey: `answer:${answerId}:${updated ? `updated:${revision}` : 'created'}`,
  });
}

export async function createCourseQuestion(user, courseId, payload = {}) {
  assertRole(user, ['student']);
  await assertCourseAccess(user, courseId);
  const question = cleanText(payload.question, 10000, '问题', { required: true });
  const category = cleanText(payload.category || '自主提问', 120, '问题分类') || '自主提问';
  if (payload.anonymous !== undefined && typeof payload.anonymous !== 'boolean') {
    throw new HttpError(400, 'anonymous 必须为布尔值', 'INVALID_ANONYMOUS');
  }
  const classId = payload.classId ? cleanText(payload.classId, 180, 'classId', { required: true }) : null;
  if (classId) {
    const member = await get(`SELECT cl.id FROM classes cl
      JOIN class_members cm ON cm.class_id = cl.id AND cm.user_id = ?
      WHERE cl.id = ? AND cl.tenant_id = ? AND cl.course_id = ?`, user.id, classId, user.tenantId, courseId);
    if (!member) throw new HttpError(422, 'classId 不属于当前学生的课程班级', 'INVALID_QUESTION_CLASS');
  }
  const id = newId();
  await transaction(async () => {
    await run(`INSERT INTO questions(id, tenant_id, course_id, class_id, author_id, question, category, anonymous, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, '待回答')`, id, user.tenantId, courseId, classId, user.id, question, category, payload.anonymous ? 1 : 0);
    await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json)
      VALUES (?, ?, ?, ?, 'question', '', ?)`, newId(), user.tenantId, courseId, user.id, JSON.stringify({ questionId: id, category }));
    await notifyQuestionTeachers(user, { id, course_id: courseId, anonymous: payload.anonymous ? 1 : 0 });
    await auditBusiness(user, 'create', 'questions', id, { courseId, classId, anonymous: Boolean(payload.anonymous) });
  });
  return questionDto(await questionRow(id, user.tenantId), user);
}
export async function getQuestion(user, questionId) {
  const row = await questionRow(questionId, user.tenantId);
  if (!row) throw new HttpError(404, '问题不存在', 'QUESTION_NOT_FOUND');
  await assertCanViewQuestion(user, row);
  return questionDto(row, user);
}

export async function listAnswers(user, questionId) {
  const question = await get('SELECT * FROM questions WHERE id = ? AND tenant_id = ?', questionId, user.tenantId);
  if (!question) throw new HttpError(404, '问题不存在', 'QUESTION_NOT_FOUND');
  await assertCanViewQuestion(user, question);
  const rows = await all(`SELECT a.*, u.name AS teacher_name,
      COALESCE((SELECT MAX(ar.revision_no) FROM answer_revisions ar
        WHERE ar.tenant_id = a.tenant_id AND ar.answer_id = a.id), 1) AS revision
    FROM answers a
    JOIN users u ON u.id = a.teacher_id AND u.tenant_id = a.tenant_id
    WHERE a.tenant_id = ? AND a.question_id = ?
    ORDER BY a.created_at ASC, a.id ASC`, user.tenantId, questionId);
  return rows.map(answerDto);
}

async function answerRow(user, answerId) {
  return await get(`SELECT a.*, u.name AS teacher_name,
      COALESCE((SELECT MAX(ar.revision_no) FROM answer_revisions ar
        WHERE ar.tenant_id = a.tenant_id AND ar.answer_id = a.id), 1) AS revision
    FROM answers a JOIN users u ON u.id = a.teacher_id AND u.tenant_id = a.tenant_id
    WHERE a.id = ? AND a.tenant_id = ?`, answerId, user.tenantId);
}

export async function createAnswer(user, questionId, content, idempotencyKey = '') {
  assertRole(user, ['teacher', 'admin']);
  const cleanContent = cleanText(content, 20000, '答复内容', { required: true });
  const key = String(idempotencyKey || '').trim();
  if (key.length > 180) throw new HttpError(400, 'Idempotency-Key 不能超过 180 个字符', 'INVALID_IDEMPOTENCY_KEY');
  const requestHash = createHash('sha256').update(JSON.stringify({ questionId, content: cleanContent })).digest('hex');
  let answerId;
  let questionUpdatedAt;
  await transaction(async () => {
    const question = await get('SELECT * FROM questions WHERE id = ? AND tenant_id = ? FOR UPDATE', questionId, user.tenantId);
    if (!question) throw new HttpError(404, '问题不存在', 'QUESTION_NOT_FOUND');
    if (!question.course_id) throw new HttpError(403, '该问题未关联课程', 'FORBIDDEN');
    await assertTeacherCourse(user, question.course_id);

    if (key) {
      // Serialize key reuse across different questions as well as same-question retries.
      await run('SELECT pg_advisory_xact_lock(hashtext(?))', String(user.tenantId) + ':' + String(user.id) + ':' + key);
      const prior = await get(`SELECT request_hash, answer_id FROM answer_idempotency_keys
        WHERE tenant_id = ? AND teacher_id = ? AND idempotency_key = ?`, user.tenantId, user.id, key);
      if (prior) {
        if (prior.request_hash !== requestHash) throw new HttpError(409, 'Idempotency-Key 已用于其他答复请求', 'IDEMPOTENCY_KEY_REUSED');
        answerId = prior.answer_id;
        questionUpdatedAt = question.updated_at;
        return;
      }
    }

    answerId = newId();
    const created = await get(`INSERT INTO answers(id, tenant_id, question_id, teacher_id, content)
      VALUES (?, ?, ?, ?, ?) RETURNING created_at`, answerId, user.tenantId, questionId, user.id, cleanContent);
    await run(`INSERT INTO answer_revisions(id, tenant_id, answer_id, revision_no, content, edited_by, created_at)
      VALUES (?, ?, ?, 1, ?, ?, ?)`, newId(), user.tenantId, answerId, cleanContent, user.id, isoTime(created.created_at) || now());
    const updated = await get(`UPDATE questions SET status = '已回答', updated_at = ?
      WHERE id = ? AND tenant_id = ? RETURNING updated_at`, now(), questionId, user.tenantId);
    questionUpdatedAt = updated.updated_at;
    if (key) {
      await run(`INSERT INTO answer_idempotency_keys(tenant_id, teacher_id, idempotency_key, request_hash, answer_id)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT (tenant_id, teacher_id, idempotency_key) DO NOTHING`,
      user.tenantId, user.id, key, requestHash, answerId);
      const stored = await get(`SELECT request_hash, answer_id FROM answer_idempotency_keys
        WHERE tenant_id = ? AND teacher_id = ? AND idempotency_key = ?`, user.tenantId, user.id, key);
      if (stored.request_hash !== requestHash) throw new HttpError(409, 'Idempotency-Key 已用于其他答复请求', 'IDEMPOTENCY_KEY_REUSED');
      answerId = stored.answer_id;
    }
    await notifyQuestionAuthor(user, question, answerId, 1, false);
    await auditBusiness(user, 'create', 'answers', answerId, { questionId, idempotent: Boolean(key) });
  });
  const dto = answerDto(await answerRow(user, answerId));
  const question = await get('SELECT updated_at FROM questions WHERE id = ? AND tenant_id = ?', questionId, user.tenantId);
  return { ...dto, question: { status: 'answered', updatedAt: isoTime(questionUpdatedAt || question?.updated_at) } };
}

export async function updateAnswer(user, answerId, content) {
  assertRole(user, ['teacher', 'admin']);
  const cleanContent = cleanText(content, 20000, '答复内容', { required: true });
  await transaction(async () => {
    const row = await get('SELECT * FROM answers WHERE id = ? AND tenant_id = ? FOR UPDATE', answerId, user.tenantId);
    if (!row) throw new HttpError(404, '答复不存在', 'ANSWER_NOT_FOUND');
    const question = await get('SELECT * FROM questions WHERE id = ? AND tenant_id = ?', row.question_id, user.tenantId);
    if (!question?.course_id) throw new HttpError(403, '无权修改该答复', 'FORBIDDEN');
    await assertTeacherCourse(user, question.course_id);
    if (row.content === cleanContent) return;
    const latest = await get(`SELECT COALESCE(MAX(revision_no), 0) AS revision_no FROM answer_revisions
      WHERE tenant_id = ? AND answer_id = ?`, user.tenantId, answerId);
    const latestRevision = Number(latest.revision_no);
    const editedAt = now();
    if (!latestRevision) {
      // Answers written by earlier versions may lack a baseline revision.
      await run(`INSERT INTO answer_revisions(id, tenant_id, answer_id, revision_no, content, edited_by, created_at)
        VALUES (?, ?, ?, 1, ?, ?, ?)`, newId(), user.tenantId, answerId, row.content, row.teacher_id, isoTime(row.created_at) || editedAt);
    }
    const revision = Math.max(1, latestRevision) + 1;
    await run(`INSERT INTO answer_revisions(id, tenant_id, answer_id, revision_no, content, edited_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, newId(), user.tenantId, answerId, revision, cleanContent, user.id, editedAt);
    await run('UPDATE answers SET content = ?, updated_at = ? WHERE id = ? AND tenant_id = ?', cleanContent, editedAt, answerId, user.tenantId);
    await notifyQuestionAuthor(user, question, answerId, revision, true);
    await auditBusiness(user, 'update', 'answers', answerId, { questionId: row.question_id, revision });
  });
  return answerDto(await answerRow(user, answerId));
}

export async function listAnswerRevisions(user, answerId) {
  const answer = await get('SELECT question_id FROM answers WHERE id = ? AND tenant_id = ?', answerId, user.tenantId);
  if (!answer) throw new HttpError(404, '答复不存在', 'ANSWER_NOT_FOUND');
  const question = await get('SELECT * FROM questions WHERE id = ? AND tenant_id = ?', answer.question_id, user.tenantId);
  if (!question) throw new HttpError(404, '问题不存在', 'QUESTION_NOT_FOUND');
  await assertCanViewQuestion(user, question);
  const rows = await all(`SELECT r.revision_no, r.content, r.edited_by, u.name AS editor_name, r.created_at
    FROM answer_revisions r JOIN users u ON u.id = r.edited_by AND u.tenant_id = r.tenant_id
    WHERE r.tenant_id = ? AND r.answer_id = ? ORDER BY r.revision_no ASC`, user.tenantId, answerId);
  return rows.map((row) => ({
    revision: Number(row.revision_no),
    content: row.content,
    editedBy: { teacherId: row.edited_by, displayName: row.editor_name },
    createdAt: isoTime(row.created_at),
  }));
}