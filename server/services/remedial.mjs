import { createHash } from 'node:crypto';
import { HttpError } from '../auth.mjs';
import { transaction } from '../db.mjs';
import {
  all, auditBusiness, assertTeacherCourse, cleanText, get, isoTime, newId, now, run,
} from './learning-common.mjs';
import { teacherCourseIds } from './authorization.mjs';
import { isPublishedKnowledgePassage, publishedKnowledgePassage, publishedKnowledgeResource } from './kb-files.mjs';
import { notify } from './notifications.mjs';

const SUBMITTABLE_TASK_STATUSES = Object.freeze(['pending', 'in_progress', 'overdue']);
const SUBMITTABLE_TASK_STATUS_SQL = SUBMITTABLE_TASK_STATUSES.map(() => '?').join(',');
const REVIEWABLE_TASK_STATUS = 'submitted';
const REVIEWABLE_COMPLETION_STATUS = 'submitted';
const REMEDIAL_LIFECYCLE_EVENTS = Object.freeze({
  created: { eventType: 'remedial.task.created', title: '新增补学任务', status: 'pending' },
  restored: { eventType: 'remedial.task.restored', title: '补学任务已恢复', status: 'pending' },
  cancelled: { eventType: 'remedial.task.cancelled', title: '补学任务已取消', status: 'cancelled' },
});

function remedialHref(task, role) {
  const query = new URLSearchParams({
    course: String(task.course_id), session: String(task.course_session_id),
    task: String(task.id), tab: 'remedial',
  });
  return `#/${role === 'teacher' ? 't-learning' : 's-learning'}?${query}`;
}

function remedialDetail(task, status) {
  return `任务：${task.id}；课次：${task.course_session_id}；状态：${status}。`;
}

function remedialVersion(task) {
  const version = Number(task.notification_version);
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new HttpError(500, '补学任务通知版本无效', 'REMEDIAL_NOTIFICATION_VERSION_INVALID');
  }
  return version;
}

// Call from the same transaction as the task transition. notify() persists in
// that transaction and only publishes to the stream after the outer commit.
export async function notifyRemedialTaskStudents(task, event) {
  const lifecycle = REMEDIAL_LIFECYCLE_EVENTS[event];
  if (!lifecycle) throw new HttpError(422, '补学任务通知事件无效', 'INVALID_REMEDIAL_NOTIFICATION_EVENT');
  if (!task?.tenant_id || !task.id || !task.course_id || !task.course_session_id || !task.student_user_id) {
    throw new HttpError(500, '补学任务通知缺少任务或课次信息', 'REMEDIAL_NOTIFICATION_SCOPE_REQUIRED');
  }
  const version = remedialVersion(task);
  return await notify({
    tenantId: task.tenant_id, userId: task.student_user_id,
    title: lifecycle.title, detail: remedialDetail(task, lifecycle.status),
    eventType: lifecycle.eventType, courseId: task.course_id,
    entityType: 'remedial_task', entityId: task.id,
    href: remedialHref(task, 'student'),
    dedupeKey: `remedial:${task.id}:version:${version}:${event}`,
  });
}

async function remedialTeacherTeam(task) {
  return await all(`SELECT DISTINCT u.id FROM users u
    WHERE u.tenant_id = ? AND u.status = 'active' AND u.account_type = 'teacher' AND (
      EXISTS (SELECT 1 FROM courses c WHERE c.id = ? AND c.tenant_id = u.tenant_id AND c.owner_id = u.id)
      OR EXISTS (SELECT 1 FROM course_members cm WHERE cm.course_id = ? AND cm.tenant_id = u.tenant_id
        AND cm.user_id = u.id AND cm.role IN ('teacher', 'ta'))
    ) ORDER BY u.id`, task.tenant_id, task.course_id, task.course_id);
}

async function notifyRemedialTeachers(task, attemptNo) {
  const teachers = await remedialTeacherTeam(task);
  const results = [];
  for (const teacher of teachers) {
    results.push(await notify({
      tenantId: task.tenant_id, userId: teacher.id,
      title: '补学任务待审核', detail: remedialDetail(task, 'submitted'),
      eventType: 'remedial.submission.submitted', courseId: task.course_id,
      entityType: 'remedial_task', entityId: task.id,
      href: remedialHref(task, 'teacher'),
      dedupeKey: `remedial:${task.id}:attempt:${attemptNo}:submitted`,
    }));
  }
  return results;
}

async function notifyRemedialStudentReview(task, completion) {
  const status = completion.status;
  if (!['completed', 'needs_revision'].includes(status)) {
    throw new HttpError(500, '补学审核通知状态无效', 'REMEDIAL_NOTIFICATION_STATUS_INVALID');
  }
  return await notify({
    tenantId: task.tenant_id, userId: task.student_user_id,
    title: status === 'completed' ? '补学任务审核完成' : '补学任务需要补充',
    detail: remedialDetail(task, status),
    eventType: `remedial.review.${status}`, courseId: task.course_id,
    entityType: 'remedial_task', entityId: task.id,
    href: remedialHref(task, 'student'),
    dedupeKey: `remedial:${task.id}:attempt:${completion.attempt_no}:review:${status}`,
  });
}

function assertSubmittableTask(task) {
  if (task.status === 'cancelled') throw new HttpError(409, '补学任务已取消', 'REMEDIAL_TASK_CANCELLED');
  if (task.status === 'completed') throw new HttpError(409, '补学任务已完成，不能再次提交', 'REMEDIAL_TASK_ALREADY_COMPLETED');
  if (task.status === 'submitted') throw new HttpError(409, '补学任务已提交，请等待教师审核', 'REMEDIAL_TASK_ALREADY_SUBMITTED');
  if (!SUBMITTABLE_TASK_STATUSES.includes(task.status)) {
    throw new HttpError(409, '补学任务当前状态不允许提交', 'REMEDIAL_TASK_STATE_CONFLICT');
  }
}

function assertReviewableTask(task) {
  if (!task) throw new HttpError(404, '补学任务不存在', 'REMEDIAL_TASK_NOT_FOUND');
  if (task.status === 'cancelled') throw new HttpError(409, '补学任务已取消，不能审核', 'REMEDIAL_TASK_CANCELLED');
  if (task.status === 'completed') throw new HttpError(409, '补学任务已完成，不能重复审核', 'REMEDIAL_TASK_ALREADY_COMPLETED');
  if (task.status !== REVIEWABLE_TASK_STATUS) {
    throw new HttpError(409, '补学任务尚未提交，不能审核', 'REMEDIAL_TASK_NOT_SUBMITTED');
  }
}

function idempotencyKey(user, provided, fingerprint) {
  const raw = String(provided || '').trim() || fingerprint;
  if (raw.length < 8 || raw.length > 180) throw new HttpError(400, 'Idempotency-Key 必须为 8 到 180 个字符', 'INVALID_IDEMPOTENCY_KEY');
  return `${user.id}:${raw}`;
}

async function assertRemedialReplay(existing, { user, taskId, text, attachmentIds, activities }) {
  const [storedFiles, storedActivities] = await Promise.all([
    all(`SELECT file_id FROM remedial_completion_files WHERE tenant_id = ? AND completion_id = ? ORDER BY file_id`, user.tenantId, existing.id),
    all(`SELECT resource_kind, resource_id, resource_version FROM remedial_completion_activities
      WHERE tenant_id = ? AND completion_id = ? ORDER BY resource_kind, resource_id, resource_version`, user.tenantId, existing.id),
  ]);
  const expectedFiles = [...attachmentIds].sort();
  const actualFiles = storedFiles.map((row) => row.file_id);
  const expectedActivities = activities.map((item) => [item.kind, item.id, item.version]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const actualActivities = storedActivities.map((row) => [row.resource_kind, row.resource_id, row.resource_version]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (existing.task_id !== taskId || existing.submission_text !== text
    || JSON.stringify(actualFiles) !== JSON.stringify(expectedFiles)
    || JSON.stringify(actualActivities) !== JSON.stringify(expectedActivities)) {
    throw new HttpError(409, 'Idempotency-Key 已用于其他补学提交内容', 'IDEMPOTENCY_KEY_REUSED');
  }
  return existing;
}

async function validateActivityRefs(user, refs) {
  if (!Array.isArray(refs)) return [];
  if (refs.length > 30) throw new HttpError(422, 'activityRefs 最多 30 项', 'TOO_MANY_ACTIVITY_REFS');
  const clean = [];
  for (const item of refs) {
    const kind = String(item?.kind || '').trim();
    const id = cleanText(item?.id, 180, 'activityRef.id', { required: true });
    const version = cleanText(item?.version || '', 120, 'activityRef.version');
    if (kind === 'knowledge') {
      if (!isPublishedKnowledgePassage(id)) throw new HttpError(422, '学习活动引用的知识资源未发布或不存在', 'INVALID_ACTIVITY_REF');
    } else if (kind === 'media') {
      const row = await get(`SELECT m.id FROM media_assets m JOIN media_publications mp ON mp.media_id = m.id
        JOIN class_members cm ON cm.class_id = mp.class_id AND cm.user_id = ?
        WHERE m.id = ? AND m.tenant_id = ? AND mp.unpublished_at IS NULL
          AND (mp.available_from IS NULL OR mp.available_from <= now())
          AND (mp.available_until IS NULL OR mp.available_until > now())`, user.id, id, user.tenantId);
      if (!row) throw new HttpError(422, '学习活动引用的媒体不可访问', 'INVALID_ACTIVITY_REF');
    } else if (kind === 'link') {
      let url;
      try { url = new URL(id); } catch { throw new HttpError(422, 'activityRefs.link 必须是有效 URL', 'INVALID_ACTIVITY_REF'); }
      if (url.protocol !== 'https:' || url.username || url.password) throw new HttpError(422, 'activityRefs.link 只允许 HTTPS URL', 'INVALID_ACTIVITY_REF');
    } else if (kind === 'file') {
      const row = await get(`SELECT id FROM files WHERE id = ? AND tenant_id = ? AND owner_id = ? AND status = 'ready'`, id, user.tenantId, user.id);
      if (!row) throw new HttpError(422, '学习活动引用的附件不可访问', 'INVALID_ACTIVITY_REF');
    } else {
      throw new HttpError(422, 'activityRefs.kind 无效', 'INVALID_ACTIVITY_REF');
    }
    clean.push({ kind, id, version });
  }
  const unique = new Map(clean.map((item) => [`${item.kind}:${item.id}:${item.version}`, item]));
  return [...unique.values()];
}

export async function listRemedialTasks(user, courseSessionId = '') {
  let rows;
  if (user.accountType === 'admin') {
    rows = await all(`SELECT t.*, u.name AS student_name, cs.starts_at, cs.ends_at, cs.location
      FROM remedial_tasks t JOIN users u ON u.id = t.student_user_id AND u.tenant_id = t.tenant_id
      JOIN course_sessions cs ON cs.id = t.course_session_id AND cs.tenant_id = t.tenant_id
      WHERE t.tenant_id = ? AND (?::text = '' OR t.course_session_id = ?)
      ORDER BY t.due_at NULLS LAST, t.created_at DESC, t.id LIMIT 500`, user.tenantId, courseSessionId, courseSessionId);
  } else if (user.accountType === 'teacher') {
    const courseIds = await teacherCourseIds(user);
    if (!courseIds.length) return { items: [] };
    rows = await all(`SELECT t.*, u.name AS student_name, cs.starts_at, cs.ends_at, cs.location
      FROM remedial_tasks t JOIN users u ON u.id = t.student_user_id AND u.tenant_id = t.tenant_id
      JOIN course_sessions cs ON cs.id = t.course_session_id AND cs.tenant_id = t.tenant_id
      WHERE t.tenant_id = ? AND t.course_id = ANY(?::text[]) AND (?::text = '' OR t.course_session_id = ?)
      ORDER BY t.due_at NULLS LAST, t.created_at DESC, t.id LIMIT 500`, user.tenantId, courseIds, courseSessionId, courseSessionId);
  } else {
    rows = await all(`SELECT t.*, u.name AS student_name, cs.starts_at, cs.ends_at, cs.location
      FROM remedial_tasks t JOIN users u ON u.id = t.student_user_id AND u.tenant_id = t.tenant_id
      JOIN course_sessions cs ON cs.id = t.course_session_id AND cs.tenant_id = t.tenant_id
      WHERE t.tenant_id = ? AND t.student_user_id = ? AND (?::text = '' OR t.course_session_id = ?)
      ORDER BY t.due_at NULLS LAST, t.created_at DESC, t.id LIMIT 200`, user.tenantId, user.id, courseSessionId, courseSessionId);
  }
  const ids = rows.map((row) => row.id);
  const resources = ids.length ? await all(`SELECT task_id, resource_kind, resource_id, resource_version, label
    FROM remedial_task_resources WHERE task_id = ANY(?::text[]) ORDER BY task_id, sort_order, id`, ids) : [];
  const completions = ids.length ? await all(`SELECT DISTINCT ON (task_id) task_id, id, status, submitted_at, feedback
    FROM remedial_completions WHERE task_id = ANY(?::text[]) ORDER BY task_id, attempt_no DESC`, ids) : [];
  const completionIds = completions.map((item) => item.id);
  const completionFiles = completionIds.length ? await all(`SELECT cf.completion_id, f.id, f.name, f.mime, f.size
    FROM remedial_completion_files cf JOIN files f ON f.id = cf.file_id AND f.tenant_id = cf.tenant_id
    WHERE cf.tenant_id = ? AND cf.completion_id = ANY(?::text[]) ORDER BY f.name, f.id`, user.tenantId, completionIds) : [];
  const resourceMap = new Map();
  for (const item of resources) resourceMap.set(item.task_id, [...(resourceMap.get(item.task_id) || []), item]);
  const completionMap = new Map(completions.map((item) => [item.task_id, item]));
  const fileMap = new Map();
  for (const item of completionFiles) {
    fileMap.set(item.completion_id, [...(fileMap.get(item.completion_id) || []), {
      id: item.id, name: item.name, mimeType: item.mime, sizeBytes: item.size,
      downloadUrl: `/api/remedial-completions/${encodeURIComponent(item.completion_id)}/attachments/${encodeURIComponent(item.id)}/download`,
    }]);
  }
  return { items: rows.map((row) => ({
    id: row.id,
    courseId: row.course_id,
    courseSessionId: row.course_session_id,
    courseSessionStartsAt: isoTime(row.starts_at),
    courseSessionEndsAt: isoTime(row.ends_at),
    courseSessionLocation: row.location || '',
    studentId: row.student_user_id,
    studentName: row.student_name,
    dueAt: isoTime(row.due_at),
    status: row.status,
    completedAt: isoTime(row.completed_at),
    resources: (resourceMap.get(row.id) || []).map((item) => ({ kind: item.resource_kind, id: item.resource_id, version: item.resource_version, label: item.label })),
    latestCompletion: completionMap.has(row.id) ? {
      id: completionMap.get(row.id).id,
      status: completionMap.get(row.id).status,
      submittedAt: isoTime(completionMap.get(row.id).submitted_at),
      feedback: completionMap.get(row.id).feedback,
      attachments: fileMap.get(completionMap.get(row.id).id) || [],
    } : null,
  })) };
}

export async function completeRemedialTask(user, taskId, payload, headerIdempotencyKey = '') {
  if (user.accountType !== 'student') throw new HttpError(403, '只有学生可提交补学完成记录', 'FORBIDDEN');
  const task = await get('SELECT * FROM remedial_tasks WHERE id = ? AND tenant_id = ?', taskId, user.tenantId);
  if (!task) throw new HttpError(404, '补学任务不存在', 'REMEDIAL_TASK_NOT_FOUND');
  if (task.student_user_id !== user.id) throw new HttpError(403, '不能提交其他学生的补学任务', 'FORBIDDEN');
  const text = cleanText(payload.submissionText || '', 20000, '补学内容');
  const attachmentIds = Array.isArray(payload.attachmentIds) ? [...new Set(payload.attachmentIds.map((id) => cleanText(id, 180, '附件 ID', { required: true })))] : [];
  if (attachmentIds.length > 10) throw new HttpError(422, '补学附件最多 10 个', 'TOO_MANY_ATTACHMENTS');
  const activities = await validateActivityRefs(user, payload.activityRefs || []);
  if (!text && !attachmentIds.length && !activities.length) throw new HttpError(422, '请提交文字、附件或有效学习活动记录', 'COMPLETION_EVIDENCE_REQUIRED');
  if (attachmentIds.length) {
    const files = await all(`SELECT id FROM files WHERE tenant_id = ? AND owner_id = ? AND status = 'ready' AND id = ANY(?::text[])`, user.tenantId, user.id, attachmentIds);
    if (files.length !== attachmentIds.length) throw new HttpError(422, '附件不存在、未就绪或不属于当前学生', 'INVALID_ATTACHMENT');
  }
  const fingerprint = createHash('sha256').update(JSON.stringify({ text, attachmentIds: attachmentIds.sort(), activities })).digest('hex');
  const idem = idempotencyKey(user, headerIdempotencyKey || payload.idempotencyKey, fingerprint);
  let result;
  await transaction(async () => {
    await run('SELECT pg_advisory_xact_lock(hashtext(?))', String(user.tenantId) + ':' + idem);
    const locked = await get('SELECT * FROM remedial_tasks WHERE id = ? AND tenant_id = ? FOR UPDATE', taskId, user.tenantId);
    if (!locked || locked.student_user_id !== user.id) throw new HttpError(404, '补学任务不存在', 'REMEDIAL_TASK_NOT_FOUND');
    const existing = await get('SELECT * FROM remedial_completions WHERE tenant_id = ? AND idempotency_key = ?', user.tenantId, idem);
    if (existing) { result = await assertRemedialReplay(existing, { user, taskId, text, attachmentIds, activities }); return; }
    assertSubmittableTask(locked);
    const attemptNo = Number((await get('SELECT COALESCE(MAX(attempt_no), 0) + 1 AS next FROM remedial_completions WHERE tenant_id = ? AND task_id = ?', user.tenantId, taskId)).next);
    const completionId = newId();
    await run(`INSERT INTO remedial_completions(id, tenant_id, task_id, attempt_no, idempotency_key, submission_text, status)
      VALUES (?, ?, ?, ?, ?, ?, 'submitted')`, completionId, user.tenantId, taskId, attemptNo, idem, text);
    for (const fileId of attachmentIds) {
      await run('INSERT INTO remedial_completion_files(tenant_id, completion_id, file_id) VALUES (?, ?, ?)', user.tenantId, completionId, fileId);
    }
    for (const item of activities) {
      await run(`INSERT INTO remedial_completion_activities(id, tenant_id, completion_id, resource_kind, resource_id, resource_version)
        VALUES (?, ?, ?, ?, ?, ?)`, newId(), user.tenantId, completionId, item.kind, item.id, item.version);
    }
    const transitioned = await run(`UPDATE remedial_tasks SET status = 'submitted', completed_at = NULL, updated_at = now()
      WHERE id = ? AND tenant_id = ? AND status IN (${SUBMITTABLE_TASK_STATUS_SQL}) RETURNING id`,
    taskId, user.tenantId, ...SUBMITTABLE_TASK_STATUSES);
    if (!transitioned.changes) throw new HttpError(409, '补学任务状态已变化，请刷新后重试', 'REMEDIAL_TASK_STATE_CONFLICT');
    await notifyRemedialTeachers(locked, attemptNo);
    await auditBusiness(user, 'complete', 'remedial_tasks', taskId, { completionId, attemptNo, attachmentCount: attachmentIds.length, activityCount: activities.length });
    result = await get('SELECT * FROM remedial_completions WHERE id = ?', completionId);
  });
  return {
    id: result.id, taskId, attemptNo: result.attempt_no,
    status: result.status, submittedAt: isoTime(result.submitted_at),
  };
}

export async function assertCanManageRemedialTask(user, task) {
  await assertTeacherCourse(user, task.course_id);
}

export async function reviewRemedialCompletion(user, taskId, payload) {
  const task = await get('SELECT * FROM remedial_tasks WHERE id = ? AND tenant_id = ?', taskId, user.tenantId);
  if (!task) throw new HttpError(404, '补学任务不存在', 'REMEDIAL_TASK_NOT_FOUND');
  await assertTeacherCourse(user, task.course_id);
  const status = String(payload.status || '');
  if (!['completed','needs_revision'].includes(status)) throw new HttpError(422, 'status 必须为 completed 或 needs_revision', 'INVALID_REMEDIAL_REVIEW_STATUS');
  const feedback = cleanText(payload.feedback || '', 4000, '教师反馈');
  let result;
  await transaction(async () => {
    const locked = await get('SELECT * FROM remedial_tasks WHERE id = ? AND tenant_id = ? FOR UPDATE', taskId, user.tenantId);
    assertReviewableTask(locked);
    const completion = await get(`SELECT * FROM remedial_completions WHERE tenant_id = ? AND task_id = ?
      ORDER BY attempt_no DESC, id DESC LIMIT 1 FOR UPDATE`, user.tenantId, taskId);
    if (!completion) throw new HttpError(409, '学生尚未提交补学证据', 'COMPLETION_NOT_SUBMITTED');
    if (completion.status !== REVIEWABLE_COMPLETION_STATUS) throw new HttpError(409, '最新补学证据已审核，请等待学生重新提交', 'COMPLETION_ALREADY_REVIEWED');
    const reviewed = await run(`UPDATE remedial_completions SET status = ?, reviewed_by = ?, reviewed_at = now(), feedback = ?
      WHERE id = ? AND tenant_id = ? AND task_id = ? AND status = ? RETURNING *`,
    status, user.id, feedback, completion.id, user.tenantId, taskId, REVIEWABLE_COMPLETION_STATUS);
    if (!reviewed.changes) throw new HttpError(409, '最新补学证据已审核，请等待学生重新提交', 'COMPLETION_ALREADY_REVIEWED');
    const nextTaskStatus = status === 'completed' ? 'completed' : 'in_progress';
    const transitioned = await run(`UPDATE remedial_tasks SET status = ?, completed_at = CASE WHEN ? = 'completed' THEN now() ELSE NULL END, updated_at = now()
      WHERE id = ? AND tenant_id = ? AND status = ? RETURNING id`, nextTaskStatus, nextTaskStatus, taskId, user.tenantId, REVIEWABLE_TASK_STATUS);
    if (!transitioned.changes) throw new HttpError(409, '补学任务状态已变化，请刷新后重试', 'REMEDIAL_REVIEW_STATE_CONFLICT');
    await notifyRemedialStudentReview(locked, reviewed.rows[0]);
    await auditBusiness(user, 'review_completion', 'remedial_tasks', taskId, { completionId: completion.id, status });
    result = reviewed.rows[0];
  });
  return { id: result.id, taskId, status: result.status, reviewedAt: isoTime(result.reviewed_at), feedback: result.feedback };
}
async function resolveTaskResource(task, item) {
  const kind = cleanText(item?.kind, 20, 'resource.kind', { required: true });
  const id = cleanText(item?.id, 500, 'resource.id', { required: true });
  const requestedVersion = cleanText(item?.version || '', 180, 'resource.version');
  let label = '';
  let version = '';

  if (kind === 'knowledge') {
    const passage = publishedKnowledgePassage(id);
    if (!passage) throw new HttpError(422, '知识资源尚未发布或不存在', 'INVALID_REMEDIAL_RESOURCE');
    label = passage.title || passage.chapter || passage.documentTitle;
    version = publishedKnowledgeResource(passage.documentId)?.version || '';
  } else if (kind === 'media') {
    const row = await get(`SELECT id, title, updated_at FROM media_assets
      WHERE id = ? AND tenant_id = ? AND course_id = ? AND ingest_status = 'ready'
        AND (course_session_id IS NULL OR course_session_id = ?)`, id, task.tenant_id, task.course_id, task.course_session_id);
    if (!row) throw new HttpError(422, '媒体资源不属于该课程课次或尚不可用', 'INVALID_REMEDIAL_RESOURCE');
    label = row.title;
    version = isoTime(row.updated_at) || '';
  } else if (kind === 'file') {
    const row = await get(`SELECT f.id, f.name, f.created_at FROM files f
      WHERE f.id = ? AND f.tenant_id = ? AND f.status = 'ready' AND (
        (f.entity_type = 'course' AND f.entity_id = ?) OR
        (f.entity_type = 'material' AND EXISTS (
          SELECT 1 FROM materials m WHERE m.id = f.entity_id AND m.tenant_id = f.tenant_id AND m.course_id = ?
        )) OR
        (f.entity_type = 'knowledge_note' AND EXISTS (
          SELECT 1 FROM knowledge_notes n WHERE n.id = f.entity_id AND n.tenant_id = f.tenant_id
            AND (n.course_id = ? OR n.course_id IS NULL)
        )) OR
        (f.entity_type = 'assignment' AND EXISTS (
          SELECT 1 FROM assignments a WHERE a.id = f.entity_id AND a.tenant_id = f.tenant_id
            AND a.course_id = ? AND (a.course_session_id IS NULL OR a.course_session_id = ?)
        ))
      )`, id, task.tenant_id, task.course_id, task.course_id, task.course_id, task.course_id, task.course_session_id);
    if (!row) throw new HttpError(422, '文件未关联到该课程课次或尚不可用', 'INVALID_REMEDIAL_RESOURCE');
    label = row.name;
    version = isoTime(row.created_at) || '';
  } else if (kind === 'link') {
    let url;
    try { url = new URL(id); } catch { throw new HttpError(422, '链接资源 ID 必须为 HTTPS URL', 'INVALID_REMEDIAL_RESOURCE'); }
    if (url.protocol !== 'https:' || url.username || url.password) throw new HttpError(422, '仅支持安全的 HTTPS 链接', 'INVALID_REMEDIAL_RESOURCE');
    const row = await get(`SELECT title, updated_at FROM materials
      WHERE tenant_id = ? AND course_id = ? AND url = ? AND url <> ''
      ORDER BY updated_at DESC, id DESC LIMIT 1`, task.tenant_id, task.course_id, id);
    if (!row) throw new HttpError(422, '链接未登记为该课程资料', 'INVALID_REMEDIAL_RESOURCE');
    label = row.title;
    version = isoTime(row.updated_at) || '';
  } else {
    throw new HttpError(422, 'resource.kind 无效', 'INVALID_REMEDIAL_RESOURCE');
  }

  if (requestedVersion && requestedVersion !== version) {
    throw new HttpError(409, '资源版本已变化，请刷新后重试', 'REMEDIAL_RESOURCE_VERSION_MISMATCH');
  }
  return { kind, id, version, label };
}

export async function getRemedialCompletionFile(user, completionId, fileId) {
  const completion = await get(`SELECT c.*, t.course_id, t.student_user_id FROM remedial_completions c
    JOIN remedial_tasks t ON t.id = c.task_id AND t.tenant_id = c.tenant_id
    WHERE c.id = ? AND c.tenant_id = ?`, completionId, user.tenantId);
  if (!completion) throw new HttpError(404, '补学提交记录不存在', 'REMEDIAL_COMPLETION_NOT_FOUND');
  const owns = completion.student_user_id === user.id;
  const manages = user.accountType === 'admin' || (user.accountType === 'teacher' && (await teacherCourseIds(user)).includes(completion.course_id));
  if (!owns && !manages) throw new HttpError(403, '无权读取该补学附件', 'FORBIDDEN');
  const file = await get(`SELECT f.* FROM files f JOIN remedial_completion_files cf ON cf.file_id = f.id AND cf.tenant_id = f.tenant_id
    WHERE cf.completion_id = ? AND cf.file_id = ? AND f.tenant_id = ? AND f.status = 'ready'`, completionId, fileId, user.tenantId);
  if (!file) throw new HttpError(404, '补学附件不存在', 'REMEDIAL_ATTACHMENT_NOT_FOUND');
  await auditBusiness(user, 'download', 'remedial_completion_files', fileId, { completionId });
  return file;
}

export async function bindRemedialResources(user, taskId, payload = {}) {
  if (!Array.isArray(payload.resources) || payload.resources.length > 30) {
    throw new HttpError(422, 'resources 必须为最多 30 项的数组', 'INVALID_REMEDIAL_RESOURCES');
  }
  let resources;
  await transaction(async () => {
    const task = await get('SELECT * FROM remedial_tasks WHERE id = ? AND tenant_id = ? FOR UPDATE', taskId, user.tenantId);
    if (!task) throw new HttpError(404, '补学任务不存在', 'REMEDIAL_TASK_NOT_FOUND');
    await assertTeacherCourse(user, task.course_id);
    if (['submitted', 'completed', 'cancelled'].includes(task.status)) {
      throw new HttpError(409, '该补学任务当前状态不允许变更学习资源', 'REMEDIAL_RESOURCES_LOCKED');
    }
    const resolved = [];
    const seen = new Set();
    for (const item of payload.resources) {
      const resource = await resolveTaskResource(task, item);
      const key = `${resource.kind}:${resource.id}:${resource.version}`;
      if (!seen.has(key)) {
        seen.add(key);
        resolved.push(resource);
      }
    }
    await run('DELETE FROM remedial_task_resources WHERE tenant_id = ? AND task_id = ?', user.tenantId, taskId);
    for (const resource of resolved) {
      await run(`INSERT INTO remedial_task_resources(id, tenant_id, task_id, resource_kind, resource_id, resource_version, label, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, newId(), user.tenantId, taskId, resource.kind, resource.id, resource.version, resource.label, resolved.indexOf(resource));
    }
    await auditBusiness(user, 'bind_resources', 'remedial_tasks', taskId, { count: resolved.length });
    resources = resolved;
  });
  return { taskId, resources };
}