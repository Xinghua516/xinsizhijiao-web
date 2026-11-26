import { createHash } from 'node:crypto';
import { HttpError } from '../auth.mjs';
import { transaction } from '../db.mjs';
import {
  all, auditBusiness, assertStudentOnSession, assertTeacherCourse, cleanText,
  courseSession, get, isoTime, newId, now, parseDateTime, run, sessionRoster,
} from './learning-common.mjs';
import { assertCourseAccess, teacherCourseIds } from './authorization.mjs';
import { publishedKnowledgePassages } from './kb-files.mjs';
import { notify } from './notifications.mjs';

async function activePreclassTask(session) {
  return await get(`SELECT * FROM preclass_tasks WHERE tenant_id = ? AND course_session_id = ? AND is_current = true`, session.tenant_id, session.id);
}

async function hotspotRows(taskId, tenantId) {
  return await all(`SELECT id, source_id AS "sourceId", label, sort_order AS "sortOrder"
    FROM preclass_hotspots WHERE tenant_id = ? AND task_id = ? ORDER BY sort_order, id`, tenantId, taskId);
}

async function responseDto(taskId, userId) {
  const response = await get('SELECT * FROM preclass_responses WHERE task_id = ? AND student_user_id = ?', taskId, userId);
  if (!response) return null;
  const questions = await all(`SELECT content FROM preclass_questions WHERE response_id = ? ORDER BY position, id`, response.id);
  const ranked = await all(`SELECT h.id, h.source_id AS "sourceId", h.label, v.rank
    FROM preclass_response_hotspots v JOIN preclass_hotspots h ON h.id = v.hotspot_id AND h.task_id = v.task_id
    WHERE v.response_id = ? ORDER BY v.rank, h.id`, response.id);
  return {
    updatedAt: isoTime(response.updated_at),
    questions: questions.map((row) => ({ content: row.content })),
    rankedHotspots: ranked.map((row) => ({ id: row.id, sourceId: row.sourceId, label: row.label, rank: row.rank })),
    rankedHotspotIds: ranked.map((row) => row.id),
  };
}

function notificationKey(kind, tenantId, sessionId, taskId, subjectId, revision) {
  // Hash the stable identity so a student id never leaks through dedupe_key.
  const identity = createHash('sha256')
    .update(JSON.stringify([kind, tenantId, sessionId, taskId, subjectId, revision]))
    .digest('hex');
  return `preclass:${kind}:${identity}`;
}

export async function preclassTeacherTeam(tenantId, courseId) {
  return await all(`SELECT DISTINCT u.id, u.tenant_id, u.account_type FROM users u
    WHERE u.tenant_id = ? AND u.status = 'active' AND u.account_type IN ('teacher', 'admin') AND (
      EXISTS (SELECT 1 FROM courses c WHERE c.id = ? AND c.tenant_id = u.tenant_id AND c.owner_id = u.id)
      OR EXISTS (SELECT 1 FROM course_members cm WHERE cm.course_id = ? AND cm.tenant_id = u.tenant_id
        AND cm.user_id = u.id AND cm.role IN ('teacher', 'ta'))
    ) ORDER BY u.id`, tenantId, courseId, courseId);
}

async function notifyPreclassRoster(task, sessionId, students) {
  for (const student of students) {
    await notify({
      tenantId: task.tenant_id, userId: student.user_id,
      title: '课前任务已发布',
      detail: `本课次课前任务已发布，请于 ${isoTime(task.due_at)} 前完成反馈。`,
      eventType: 'preclass.published', courseId: task.course_id,
      entityType: 'preclass_task', entityId: task.id,
      href: `#/s-preview?course=${encodeURIComponent(task.course_id)}&session=${encodeURIComponent(sessionId)}`,
      dedupeKey: notificationKey('published', task.tenant_id, sessionId, task.id, student.user_id, task.version_no),
    });
  }
}

async function notifyPreclassTeachers(task, studentId, revision) {
  const teachers = await preclassTeacherTeam(task.tenant_id, task.course_id);
  for (const teacher of teachers) {
    await notify({
      tenantId: task.tenant_id, userId: teacher.id,
      title: '课前反馈已提交', detail: '有学生提交了课前反馈，请前往本课次汇总查看。',
      eventType: 'preclass.response.submitted', courseId: task.course_id,
      entityType: 'preclass_task', entityId: task.id,
      href: `#/t-preview?course=${encodeURIComponent(task.course_id)}&session=${encodeURIComponent(task.course_session_id)}`,
      dedupeKey: notificationKey('response', task.tenant_id, task.course_session_id, task.id, studentId, revision),
    });
  }
}

export async function getPreclass(user, courseId, sessionId) {
  const session = await courseSession(user, courseId, sessionId);
  const isTeacher = user.accountType === 'admin' || (await teacherCourseIds(user)).includes(courseId);
  if (!isTeacher) await assertStudentOnSession(user, session);
  const task = await activePreclassTask(session);
  if (!task) return { sessionId, taskId: null, dueAt: null, questionPrompt: '', hotspots: [], myResponse: null, status: 'not_configured' };
  const [hotspots, myResponse] = await Promise.all([
    hotspotRows(task.id, user.tenantId), responseDto(task.id, user.id),
  ]);
  return {
    taskId: task.id,
    sessionId,
    dueAt: isoTime(task.due_at),
    questionPrompt: task.question_prompt,
    status: task.status,
    hotspots,
    myResponse,
  };
}

export async function configurePreclass(user, courseId, sessionId, payload) {
  await assertTeacherCourse(user, courseId);
  const session = await courseSession(user, courseId, sessionId);
  const questionPrompt = cleanText(payload.questionPrompt || '', 4000, '课前问题提示');
  const dueAt = parseDateTime(payload.dueAt, 'dueAt');
  const hotspotIds = Array.isArray(payload.hotspotIds) ? [...new Set(payload.hotspotIds.map((id) => cleanText(id, 180, '热点 ID', { required: true })))] : [];
  if (hotspotIds.length > 30) throw new HttpError(422, '热点最多选择 30 项', 'TOO_MANY_HOTSPOTS');
  if (new Date(dueAt).getTime() <= Date.now()) throw new HttpError(422, '截止时间必须晚于当前时间', 'DUE_AT_IN_PAST');
  if (new Date(dueAt).getTime() >= new Date(session.starts_at).getTime()) throw new HttpError(422, '课前任务截止时间必须早于课次开始时间', 'DUE_AT_AFTER_SESSION');

  const sourceRows = publishedKnowledgePassages(hotspotIds);
  if (!sourceRows) throw new HttpError(422, '热点包含未发布或不存在的公共知识资源', 'INVALID_HOTSPOT_SOURCE');
  const labelBySource = new Map(sourceRows.map((row) => [row.id, row.title || row.chapter || row.documentTitle]));
  const id = newId();
  await transaction(async () => {
    const lockedSession = await get('SELECT id FROM course_sessions WHERE tenant_id = ? AND id = ? FOR UPDATE', user.tenantId, sessionId);
    if (!lockedSession) throw new HttpError(404, '课程课次不存在', 'SESSION_NOT_FOUND');
    const previous = await activePreclassTask(session);
    const versionNo = (await get(`SELECT COALESCE(MAX(version_no), 0) + 1 AS version_no FROM preclass_tasks
      WHERE tenant_id = ? AND course_session_id = ?`, user.tenantId, sessionId)).version_no;
    if (previous) {
      await run(`UPDATE preclass_tasks SET is_current = false, status = 'closed', updated_at = now()
        WHERE id = ? AND tenant_id = ?`, previous.id, user.tenantId);
      await run(`UPDATE preclass_digest_jobs SET status = 'cancelled'
        WHERE task_id = ? AND status = 'pending'`, previous.id);
    }
    await run(`INSERT INTO preclass_tasks(id, tenant_id, course_id, course_session_id, version_no, question_prompt, due_at, status, is_current, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'open', true, ?)`, id, user.tenantId, courseId, sessionId, versionNo, questionPrompt, dueAt, user.id);
    for (const [sortOrder, sourceId] of hotspotIds.entries()) {
      await run(`INSERT INTO preclass_hotspots(id, tenant_id, task_id, source_id, label, sort_order)
        VALUES (?, ?, ?, ?, ?, ?)`, newId(), user.tenantId, id, sourceId, labelBySource.get(sourceId), sortOrder);
    }
    const digestAt = new Date(new Date(session.starts_at).getTime() - 24 * 60 * 60 * 1000);
    await run(`INSERT INTO preclass_digest_jobs(id, tenant_id, task_id, run_at, status)
      VALUES (?, ?, ?, ?, ?)`, newId(), user.tenantId, id, digestAt.toISOString(), digestAt.getTime() <= Date.now() ? 'cancelled' : 'pending');
    await notifyPreclassRoster({
      id, tenant_id: user.tenantId, course_id: courseId, due_at: dueAt, version_no: versionNo,
    }, sessionId, await sessionRoster(session));
    await auditBusiness(user, 'configure', 'preclass_tasks', id, { courseId, sessionId, versionNo, dueAt, hotspotCount: hotspotIds.length });
  });
  return await getPreclass(user, courseId, sessionId);
}

export async function savePreclassResponse(user, courseId, sessionId, payload) {
  const session = await courseSession(user, courseId, sessionId);
  await assertStudentOnSession(user, session);
  const task = await activePreclassTask(session);
  if (!task || task.status !== 'open') throw new HttpError(409, '本课次课前任务尚未开放或已关闭', 'PRECLASS_CLOSED');
  if (new Date(task.due_at).getTime() <= Date.now()) throw new HttpError(409, '课前任务已过截止时间', 'PRECLASS_DEADLINE_PASSED');
  if (payload.questions !== undefined && !Array.isArray(payload.questions)) throw new HttpError(400, 'questions 必须是数组', 'INVALID_QUESTIONS');
  if (payload.rankedHotspotIds !== undefined && !Array.isArray(payload.rankedHotspotIds)) throw new HttpError(400, 'rankedHotspotIds 必须是数组', 'INVALID_HOTSPOT_RANKING');
  const questionInput = payload.questions ?? [];
  if (questionInput.length > 10) throw new HttpError(422, '最多提交 10 个问题', 'TOO_MANY_QUESTIONS');
  const questions = questionInput.map((item) => cleanText(item?.content, 2000, '问题', { required: true }));
  const rankedIds = (payload.rankedHotspotIds ?? []).map((id) => cleanText(id, 180, '热点 ID', { required: true }));
  if (rankedIds.length > 30 || new Set(rankedIds).size !== rankedIds.length) throw new HttpError(422, '热点排序不可重复，最多 30 项', 'INVALID_HOTSPOT_RANKING');
  const configured = await hotspotRows(task.id, user.tenantId);
  const validIds = new Set(configured.map((row) => row.id));
  if (rankedIds.some((id) => !validIds.has(id))) throw new HttpError(422, '排序中包含不属于本任务的热点', 'INVALID_HOTSPOT_RANKING');
  const responseId = newId();
  let savedResponseId = responseId;
  await transaction(async () => {
    const lockedTask = await get(`SELECT * FROM preclass_tasks WHERE id = ? AND tenant_id = ? FOR UPDATE`, task.id, user.tenantId);
    if (!lockedTask || !lockedTask.is_current || lockedTask.status !== 'open') throw new HttpError(409, '本课次课前任务尚未开放或已关闭', 'PRECLASS_CLOSED');
    if (new Date(lockedTask.due_at).getTime() <= Date.now()) throw new HttpError(409, '课前任务已过截止时间', 'PRECLASS_DEADLINE_PASSED');
    const existing = await get(`SELECT id FROM preclass_responses WHERE task_id = ? AND student_user_id = ? FOR UPDATE`, lockedTask.id, user.id);
    const previousQuestions = existing
      ? await all('SELECT content FROM preclass_questions WHERE response_id = ? ORDER BY position, id', existing.id)
      : [];
    const previousHotspots = existing
      ? await all('SELECT hotspot_id FROM preclass_response_hotspots WHERE response_id = ? ORDER BY rank, hotspot_id', existing.id)
      : [];
    const changed = !existing
      || JSON.stringify(questions) !== JSON.stringify(previousQuestions.map((row) => row.content))
      || JSON.stringify(rankedIds) !== JSON.stringify(previousHotspots.map((row) => row.hotspot_id));
    const latestRevision = existing
      ? Number((await get(`SELECT COALESCE(MAX(revision), 0) AS revision FROM content_revisions
          WHERE tenant_id = ? AND entity_type = 'preclass_response' AND entity_id = ?`, user.tenantId, existing.id)).revision)
      : 0;
    const revision = changed ? latestRevision + 1 : Math.max(1, latestRevision);
    if (existing && !changed) {
      await auditBusiness(user, 'submit', 'preclass_responses', existing.id, { taskId: lockedTask.id, revision, unchanged: true });
      return;
    }
    if (existing) {
      savedResponseId = existing.id;
      await run(`UPDATE preclass_responses SET submitted_at = now(), updated_at = now()
        WHERE id = ? AND tenant_id = ?`, existing.id, user.tenantId);
    } else {
      await run(`INSERT INTO preclass_responses(id, tenant_id, task_id, student_user_id, submitted_at, updated_at)
        VALUES (?, ?, ?, ?, now(), now())`, responseId, user.tenantId, lockedTask.id, user.id);
    }
    await run('DELETE FROM preclass_questions WHERE response_id = ?', savedResponseId);
    await run('DELETE FROM preclass_response_hotspots WHERE response_id = ?', savedResponseId);
    for (const [position, content] of questions.entries()) {
      await run(`INSERT INTO preclass_questions(id, tenant_id, task_id, response_id, position, content)
        VALUES (?, ?, ?, ?, ?, ?)`, newId(), user.tenantId, lockedTask.id, savedResponseId, position, content);
    }
    for (const [index, hotspotId] of rankedIds.entries()) {
      await run(`INSERT INTO preclass_response_hotspots(tenant_id, task_id, response_id, hotspot_id, rank)
        VALUES (?, ?, ?, ?, ?)`, user.tenantId, lockedTask.id, savedResponseId, hotspotId, index + 1);
    }
    // Persist only revision metadata; feedback content remains in preclass_questions.
    await run(`INSERT INTO content_revisions(id, tenant_id, entity_type, entity_id, revision, content_json, created_by)
      VALUES (?, ?, 'preclass_response', ?, ?, ?, ?)`, newId(), user.tenantId, savedResponseId, revision,
      JSON.stringify({ taskId: lockedTask.id, sessionId: lockedTask.course_session_id }), user.id);
    await notifyPreclassTeachers(lockedTask, user.id, revision);
    await auditBusiness(user, 'submit', 'preclass_responses', savedResponseId, { taskId: lockedTask.id, revision });
  });
  return { taskId: task.id, ...(await responseDto(task.id, user.id)) };
}

export async function preclassSummary(user, courseId, sessionId) {
  await assertTeacherCourse(user, courseId);
  const session = await courseSession(user, courseId, sessionId);
  const task = await activePreclassTask(session);
  const roster = await sessionRoster(session);
  if (!task) return { sessionId, taskId: null, responseCount: 0, rosterCount: roster.length, missingCount: roster.length, questions: [], hotspotResults: [], updatedAt: null };
  const responseCount = Number((await get('SELECT COUNT(*)::int AS count FROM preclass_responses WHERE task_id = ?', task.id)).count);
  const questions = await all(`SELECT MIN(content) AS content, COUNT(*)::int AS "responseCount"
    FROM preclass_questions WHERE task_id = ?
    GROUP BY regexp_replace(lower(trim(content)), '\\s+', ' ', 'g')
    ORDER BY COUNT(*) DESC, MIN(content) LIMIT 200`, task.id);
  const hotspots = await hotspotRows(task.id, user.tenantId);
  const votes = await all(`SELECT hotspot_id, COUNT(*)::int AS votes, SUM(? - rank + 1)::int AS "rankScore"
    FROM preclass_response_hotspots WHERE task_id = ? GROUP BY hotspot_id`, hotspots.length, task.id);
  const scoreMap = new Map(votes.map((row) => [row.hotspot_id, row]));
  const hotspotResults = hotspots.map((hotspot) => ({
    id: hotspot.id, sourceId: hotspot.sourceId, label: hotspot.label,
    votes: scoreMap.get(hotspot.id)?.votes || 0,
    rankScore: scoreMap.get(hotspot.id)?.rankScore || 0,
  })).sort((a, b) => b.rankScore - a.rankScore || b.votes - a.votes || a.label.localeCompare(b.label, 'zh-CN'))
    .map((item, index) => ({ ...item, rank: index + 1 }));
  return {
    sessionId, taskId: task.id, responseCount, rosterCount: roster.length,
    missingCount: Math.max(0, roster.length - responseCount), questions, hotspotResults,
    updatedAt: isoTime((await get(`SELECT MAX(updated_at) AS value FROM preclass_responses WHERE task_id = ?`, task.id))?.value || task.updated_at),
    rankingRule: `Borda: 每份有效排序按候选热点总数 N 计算 N-rank+1；同分按票数、名称排序`,
  };
}
