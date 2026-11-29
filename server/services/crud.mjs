import { HttpError } from '../auth.mjs';
import { all, get, newId, now, run, transaction } from '../db.mjs';
import { accessibleCourseIds, assertCourseAccess, assertRole, canManageQuestion, teacherCourseIds } from './authorization.mjs';
import { courseSession, isoDateInZone, isoTime, localDateTime } from './learning-common.mjs';
import { listAnswers as listAnswersFormal, createAnswer as createAnswerFormal, updateAnswer as updateAnswerFormal } from './questions.mjs';
import { notify } from './notifications.mjs';
import { publicKnowledgeLibrary } from './kb-files.mjs';

const parseJson = (value, fallback) => {
  try { return JSON.parse(value); } catch { return fallback; }
};

export async function listAnswers(user, questionId) {
  await listAnswersFormal(user, questionId);
  return await all(`SELECT a.*, u.name AS teacher_name FROM answers a
    JOIN users u ON u.id = a.teacher_id AND u.tenant_id = a.tenant_id
    WHERE a.tenant_id = ? AND a.question_id = ? ORDER BY a.created_at ASC, a.id ASC`, user.tenantId, questionId);
}

export async function createAnswer(user, questionId, content, idempotencyKey = '') {
  const result = await createAnswerFormal(user, questionId, content, idempotencyKey);
  return await get('SELECT * FROM answers WHERE id = ? AND tenant_id = ?', result.id, user.tenantId);
}

export async function updateAnswer(user, answerId, content) {
  await updateAnswerFormal(user, answerId, content);
  return await get('SELECT * FROM answers WHERE id = ? AND tenant_id = ?', answerId, user.tenantId);
}
const configs = {
  courses: {
    required: ['name'], fields: ['name', 'code', 'term', 'schedule', 'progress', 'description', 'credits', 'start_date', 'total_weeks', 'review_week', 'exam_week', 'status'], owner: true, teacher: true,
  },
  classes: {
    required: ['name', 'code'], fields: ['name', 'code', 'course_id', 'grade', 'major', 'capacity'], teacher: true,
  },
  teaching_groups: {
    required: ['name', 'course_id'], fields: ['name', 'course_id'], teacher: true,
  },
  course_sessions: {
    required: ['course_id', 'starts_at', 'ends_at'], fields: ['course_id', 'group_id', 'class_id', 'starts_at', 'ends_at', 'location', 'type'], teacher: true,
  },
  exams: {
    required: ['course_id', 'label'], fields: ['course_id', 'group_id', 'class_id', 'exam_at', 'label'], teacher: true,
  },
  questions: {
    required: ['question'], fields: ['question', 'category', 'anonymous', 'status', 'course_id', 'class_id'], author: true,
  },
  materials: {
    required: ['title', 'chapter'], fields: ['title', 'chapter', 'angle', 'content', 'url', 'source', 'adopted', 'course_id'], owner: true, teacher: true,
  },
  reminders: {
    required: ['title'], fields: ['title', 'detail', 'enabled', 'schedule', 'kind', 'course_id', 'recipient_mode', 'recipient_ids_json', 'recurrence'], owner: true, teacher: true,
  },
  question_bank: {
    required: ['stem', 'qtype'], fields: ['stem', 'qtype', 'options', 'answer', 'knowledge', 'course_id'], owner: true, teacher: true,
  },
  papers: {
    required: ['title', 'paper_json', 'paper_html'], fields: ['title', 'course', 'term', 'paper_json', 'paper_html', 'config', 'course_id'], owner: true, teacher: true,
  },
  attendance: {
    required: ['date', 'class_name', 'expected', 'present'], fields: ['date', 'class_name', 'course_name', 'expected', 'present', 'absent_ids', 'remark', 'course_id', 'class_id'], teacher: true,
  },
  assignments: {
    required: ['title'], fields: ['title', 'chapter', 'requirements', 'due_at', 'rubric', 'status', 'course_id', 'class_id', 'course_session_id'], teacher: true,
  },
  learning_events: {
    required: ['type'], fields: ['type', 'chapter', 'payload', 'course_id'], user: true,
  },
};

function cleanPayload(table, payload, partial = false) {
  const config = configs[table];
  if (!config) throw new HttpError(404, '不支持的数据表');
  const clean = {};
  for (const field of config.fields) {
    if (payload[field] !== undefined) clean[field] = payload[field];
  }
  if (!partial) {
    for (const field of config.required) {
      if (clean[field] === undefined || clean[field] === null || String(clean[field]).trim() === '') {
        throw new HttpError(400, `缺少字段：${field}`);
      }
    }
  }
  return clean;
}

async function createClassRow(user, data) {
  return await transaction(async () => {
    const id = newId();
    const columns = ['id', 'tenant_id', ...Object.keys(data)];
    const values = [id, user.tenantId, ...Object.values(data)];
    await run(`INSERT INTO classes (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`, ...values);
    await run(`INSERT INTO class_members(tenant_id, course_id, class_id, user_id, student_no)
      SELECT cm.tenant_id, cm.course_id, ?, cm.user_id,
        COALESCE(NULLIF(u.student_no, ''),
          (SELECT MIN(NULLIF(existing.student_no, '')) FROM class_members existing
            WHERE existing.tenant_id = cm.tenant_id AND existing.course_id = cm.course_id AND existing.user_id = cm.user_id),
          '')
      FROM course_members cm JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id
      WHERE cm.tenant_id = ? AND cm.course_id = ? AND cm.role = 'student'
        AND u.account_type = 'student' AND u.status = 'active'
      ON CONFLICT (class_id, user_id) DO NOTHING`, id, user.tenantId, data.course_id);
    await audit(user, 'create', 'classes', id, data);
    return serializeRow('classes', await get('SELECT * FROM classes WHERE id = ?', id));
  });
}

async function defaultCourseId(user) {
  return (await accessibleCourseIds(user))[0] || null;
}

const attendanceStatusLabels = Object.freeze({
  unknown: '未登记', present: '出勤', late: '迟到', leave: '请假', absent: '缺勤',
});

async function notifyRecipients(tenantId, recipients, payload) {
  const userIds = [...new Set(recipients.map((row) => typeof row === 'string' ? row : row?.id).filter(Boolean))];
  const results = [];
  for (const userId of userIds) results.push(await notify({ tenantId, userId, ...payload }));
  return results;
}

async function assignmentStudentRecipients(tenantId, courseId, classId = null) {
  const classFilter = classId
    ? `AND EXISTS (SELECT 1 FROM class_members class_cm JOIN classes cls ON cls.id = class_cm.class_id
        WHERE cls.tenant_id = cm.tenant_id AND cls.course_id = cm.course_id
          AND class_cm.tenant_id = cm.tenant_id AND class_cm.class_id = ? AND class_cm.user_id = cm.user_id)`
    : '';
  return await all(`SELECT DISTINCT u.id FROM course_members cm
    JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id
    WHERE cm.tenant_id = ? AND cm.course_id = ? AND cm.role = 'student'
      AND u.account_type = 'student' AND u.status = 'active' ${classFilter}
    ORDER BY u.id`, tenantId, courseId, ...(classId ? [classId] : []));
}

async function courseTeacherRecipients(tenantId, courseId) {
  return await all(`SELECT DISTINCT u.id FROM users u
    WHERE u.tenant_id = ? AND u.account_type = 'teacher' AND u.status = 'active' AND (
      EXISTS (SELECT 1 FROM courses c WHERE c.id = ? AND c.tenant_id = u.tenant_id AND c.owner_id = u.id)
      OR EXISTS (SELECT 1 FROM course_members cm WHERE cm.course_id = ? AND cm.tenant_id = u.tenant_id
        AND cm.user_id = u.id AND cm.role IN ('teacher', 'ta'))
    ) ORDER BY u.id`, tenantId, courseId, courseId);
}

async function notifyAssignmentPublished(user, assignment, eventType, version) {
  const recipients = await assignmentStudentRecipients(user.tenantId, assignment.course_id, assignment.class_id);
  return await notifyRecipients(user.tenantId, recipients, {
    title: eventType === 'assignment.created' ? '课程新增作业' : '课程发布作业',
    detail: `《${assignment.title}》已发布，请及时查看并提交。`,
    eventType, courseId: assignment.course_id, entityType: 'assignment', entityId: assignment.id,
    href: `#/s-practice?course=${encodeURIComponent(assignment.course_id)}&assignment=${encodeURIComponent(assignment.id)}`,
    dedupeKey: `assignment:${assignment.id}:published:v${version}`,
  });
}

async function assertManagedRow(user, table, row) {
  if (!row?.course_id) return;
  await assertCourseAccess(user, row.course_id);
  if (table === 'classes' && row.tenant_id && row.tenant_id !== user.tenantId) throw new HttpError(403, '无权访问该班级');
}

const SHANGHAI_OFFSET_MS = 8 * 3600000;

function shanghaiNow(instant = new Date()) {
  const shifted = new Date(instant.getTime() + SHANGHAI_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(), month: shifted.getUTCMonth(), date: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(), hour: shifted.getUTCHours(), minute: shifted.getUTCMinutes(),
  };
}

function shanghaiInstant(now, dayOffset, hour, minute) {
  return new Date(Date.UTC(now.year, now.month, now.date + dayOffset, hour - 8, minute, 0, 0));
}

export function nextReminderDate(schedule, recurrence = '', from = new Date()) {
  const value = String(schedule || '').trim();
  const mode = ['daily', 'weekly'].includes(recurrence) ? recurrence : '';
  if (!mode) {
    if (!value) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T08:00:00.000+08:00`).toISOString();
    const localDateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value);
    const date = new Date(localDateTime ? `${value}+08:00` : value);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
  }
  const time = /(\d{1,2}):(\d{2})/.exec(value);
  const hour = time ? Number(time[1]) : 8;
  const minute = time ? Number(time[2]) : 0;
  const now = shanghaiNow(from);
  if (mode === 'daily') {
    let candidate = shanghaiInstant(now, 0, hour, minute);
    if (candidate <= from) candidate = shanghaiInstant(now, 1, hour, minute);
    return candidate.toISOString();
  }
  const weekdays = [...value.matchAll(/周([一二三四五六日])/g)].map((match) => '一二三四五六日'.indexOf(match[1]) + 1);
  const allowed = weekdays.length ? weekdays : [now.weekday || 7];
  for (let offset = 0; offset < 8; offset += 1) {
    const weekday = (now.weekday + offset) % 7 || 7;
    const candidate = shanghaiInstant(now, offset, hour, minute);
    if (allowed.includes(weekday) && candidate > from) return candidate.toISOString();
  }
  return shanghaiInstant(now, 8, hour, minute).toISOString();
}

function assertReminderSchedule(reminder) {
  if (!reminder.enabled) return;
  if (['daily', 'weekly'].includes(reminder.recurrence || '') && !/\d{1,2}:\d{2}/.test(String(reminder.schedule || ''))) {
    throw new HttpError(422, '重复提醒必须包含具体时间（如 每周一、三 07:30）', 'INVALID_REMINDER_SCHEDULE');
  }
  const runAt = nextReminderDate(reminder.schedule, reminder.recurrence);
  if (!runAt) throw new HttpError(422, '启用提醒必须提供有效执行时间或重复规则', 'INVALID_REMINDER_SCHEDULE');
  if (!['daily', 'weekly'].includes(reminder.recurrence || '') && Date.parse(runAt) < Date.now()) {
    throw new HttpError(422, '单次提醒执行时间不能早于当前时间', 'REMINDER_SCHEDULE_IN_PAST');
  }
}

async function syncReminderJobs(reminder) {
  await run('DELETE FROM notification_jobs WHERE reminder_id = ? AND status = ?', reminder.id, 'pending');
  const runAt = reminder.enabled ? nextReminderDate(reminder.schedule, reminder.recurrence) : '';
  if (!runAt) return;
  if (!reminder.recurrence && Date.parse(runAt) <= Date.now()) {
    await run("UPDATE reminders SET enabled = 0 WHERE id = ? AND tenant_id = ? AND recurrence = ''", reminder.id, reminder.tenant_id);
    return;
  }
  await run(`INSERT INTO notification_jobs(id, tenant_id, reminder_id, run_at, status, recurrence) VALUES (?, ?, ?, ?, 'pending', ?)`,
    newId(), reminder.tenant_id, reminder.id, runAt, reminder.recurrence || '');
}

async function assertScopeIds(user, table, data) {
  if (!['course_sessions', 'exams', 'assignments', 'attendance', 'questions'].includes(table)) return;
  if (data.group_id) {
    const group = await get('SELECT * FROM teaching_groups WHERE id = ? AND tenant_id = ?', data.group_id, user.tenantId);
    if (!group || group.course_id !== data.course_id) throw new HttpError(400, '教学组不属于该课程');
  }
  if (data.class_id) {
    const cls = await get('SELECT * FROM classes WHERE id = ? AND tenant_id = ?', data.class_id, user.tenantId);
    if (!cls || cls.course_id !== data.course_id) throw new HttpError(400, '班级不属于该课程');
  }
  if (table === 'assignments' && data.course_session_id) {
    const session = await get('SELECT id FROM course_sessions WHERE id = ? AND tenant_id = ? AND course_id = ?', data.course_session_id, user.tenantId, data.course_id);
    if (!session) throw new HttpError(400, '课次不属于该课程');
  }
}

async function assertStudentQuestionClass(user, courseId, classId) {
  if (user.accountType !== 'student' || !classId) return;
  const member = await get('SELECT 1 FROM class_members WHERE tenant_id = ? AND class_id = ? AND user_id = ?', user.tenantId, classId, user.id);
  if (!member) throw new HttpError(403, '不能以其他班级身份提交问题', 'FORBIDDEN');
}

async function assertReminderRecipients(user, courseId, mode, value) {
  if (mode !== 'custom') return;
  let recipients = value;
  if (typeof recipients === 'string') {
    try { recipients = JSON.parse(recipients); } catch { throw new HttpError(400, '指定收件人格式无效', 'INVALID_RECIPIENTS'); }
  }
  if (!Array.isArray(recipients) || recipients.length > 500) throw new HttpError(400, '指定收件人格式无效', 'INVALID_RECIPIENTS');
  const ids = [...new Set(recipients.map((item) => String(item || '').trim()).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, '指定收件人不能为空', 'INVALID_RECIPIENTS');
  const members = await all(`SELECT u.id FROM users u JOIN course_members cm
    ON cm.user_id = u.id AND cm.tenant_id = u.tenant_id AND cm.course_id = ?
    WHERE u.tenant_id = ? AND u.status = 'active' AND u.id = ANY(?::text[])`, courseId, user.tenantId, ids);
  if (members.length !== ids.length) throw new HttpError(403, '指定收件人必须是本课程的活跃成员', 'FORBIDDEN');
}

export async function syncAllReminderJobs() {
  for (const reminder of await all('SELECT * FROM reminders')) await syncReminderJobs(reminder);
}

async function addLearningEvent(user, courseId, type, chapter = '', payload = {}, eventUserId = user.id) {
  if (!courseId) return;
  await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, newId(), user.tenantId, courseId, eventUserId, type, chapter,
    JSON.stringify(payload), now());
}

function cleanLearningPayload(type, payload) {
  const allowed = ['preview', 'question', 'debate', 'review', 'practice', 'attendance', 'progress'];
  if (!allowed.includes(type)) throw new HttpError(400, '不支持的学习事件类型');
  const clean = Array.isArray(payload) && type === 'progress'
    ? { rows: payload.slice(0, 50) }
    : (payload && typeof payload === 'object' && !Array.isArray(payload) ? { ...payload } : {});
  delete clean.score;
  return clean;
}

async function audit(user, action, entity, entityId, detail = {}) {
  await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)`, newId(), user.tenantId, user.id, action, entity, entityId, JSON.stringify(detail));
}

function serializeRow(table, row) {
  if (!row) return row;
  if (table === 'questions') return { ...row, anonymous: Boolean(row.anonymous) };
  if (table === 'materials') return { ...row, adopted: Boolean(row.adopted) };
  if (table === 'reminders') return { ...row, enabled: Boolean(row.enabled) };
  if (table === 'papers') return { ...row, config: (() => { try { return JSON.parse(row.config_json); } catch { return {}; } })() };
  return row;
}

export async function createRow(table, user, payload) {
  const config = configs[table];
  if (!config) throw new HttpError(404, '不支持的数据表');
  if (config.teacher) assertRole(user, ['teacher', 'admin']);
  if (config.fields.includes('course_id') && (payload?.course_id === undefined || payload.course_id === null || String(payload.course_id).trim() === '')) {
    throw new HttpError(400, '缺少字段：course_id', 'COURSE_ID_REQUIRED');
  }
  const data = cleanPayload(table, payload || {});
  if (config.owner) data.owner_id = user.id;
  if (config.author) data.author_id = user.id;
  if (config.user) data.user_id = user.id;
  if (data.course_id && !(await accessibleCourseIds(user)).includes(data.course_id)) throw new HttpError(403, '无权访问该课程', 'FORBIDDEN');
  await assertScopeIds(user, table, data);
  if (table === 'questions') await assertStudentQuestionClass(user, data.course_id, data.class_id);
  if (table === 'reminders') await assertReminderRecipients(user, data.course_id, data.recipient_mode, data.recipient_ids_json);
  if (table === 'reminders') assertReminderSchedule(data);
  if (table === 'learning_events') {
    data.payload_json = JSON.stringify(cleanLearningPayload(data.type, data.payload));
    delete data.payload;
  }
  if (table === 'questions') {
    data.anonymous = data.anonymous ? 1 : 0;
    data.status = data.status || '待回答';
  }
  if (table === 'materials') data.adopted = data.adopted ? 1 : 0;
  if (table === 'reminders') data.enabled = data.enabled === false ? 0 : 1;
  if (table === 'papers') {
    data.config_json = JSON.stringify(data.config || {});
    delete data.config;
  }
  if (table === 'assignments') {
    data.rubric_json = JSON.stringify(data.rubric || {});
    delete data.rubric;
  }
  if (table === 'classes') return await createClassRow(user, data);
  const id = newId();
  const columns = ['id', 'tenant_id', ...Object.keys(data)];
  const values = [id, user.tenantId, ...Object.values(data)];
  await run(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`, ...values);
  const created = await get(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (table === 'questions') await addLearningEvent(user, created.course_id, 'question', '', { questionId: id, category: created.category });
  if (table === 'reminders') await syncReminderJobs(created);
  if (table === 'assignments' && created.status === 'published') {
    await notifyAssignmentPublished(user, created, 'assignment.created', created.updated_at);
  }
  await audit(user, 'create', table, id, data);
  return serializeRow(table, created);
}

export async function updateRow(table, id, user, payload) {
  const config = configs[table];
  if (!config) throw new HttpError(404, '不支持的数据表');
  const row = await get(`SELECT * FROM ${table} WHERE id = ? AND tenant_id = ?`, id, user.tenantId);
  if (!row) throw new HttpError(404, '记录不存在');
  if (config.owner && row.owner_id !== user.id) throw new HttpError(403, '只能修改本人创建的数据');
  if (config.user && row.user_id !== user.id) throw new HttpError(403, '只能修改本人数据');
  if (table === 'questions' && !await canManageQuestion(user, id)) throw new HttpError(403, '无权修改该问题');
  if (config.teacher) {
    assertRole(user, ['teacher', 'admin']);
    await assertManagedRow(user, table, row);
  }
  const data = cleanPayload(table, payload || {}, true);
  if (data.course_id && !(await accessibleCourseIds(user)).includes(data.course_id)) throw new HttpError(403, '无权访问该课程');
  await assertScopeIds(user, table, { course_id: data.course_id || row.course_id, group_id: data.group_id ?? row.group_id, class_id: data.class_id ?? row.class_id });
  if (table === 'questions') await assertStudentQuestionClass(user, data.course_id || row.course_id, data.class_id ?? row.class_id);
  if (table === 'reminders') await assertReminderRecipients(user, data.course_id || row.course_id,
    data.recipient_mode ?? row.recipient_mode, data.recipient_ids_json ?? row.recipient_ids_json);
  if (table === 'reminders') assertReminderSchedule({ ...row, ...data });
  if (table === 'questions') {
    if (!(await teacherCourseIds(user)).includes(row.course_id)) {
      delete data.status;
      delete data.course_id;
      delete data.class_id;
    }
    if (data.anonymous !== undefined) data.anonymous = data.anonymous ? 1 : 0;
  }
  if (table === 'materials' && data.adopted !== undefined) data.adopted = data.adopted ? 1 : 0;
  if (table === 'reminders' && data.enabled !== undefined) data.enabled = data.enabled ? 1 : 0;
  if (table === 'papers' && data.config !== undefined) {
    data.config_json = JSON.stringify(data.config || {});
    delete data.config;
  }
  if (table === 'assignments' && data.rubric !== undefined) {
    data.rubric_json = JSON.stringify(data.rubric || {});
    delete data.rubric;
  }
  if (table === 'learning_events' && data.payload !== undefined) {
    data.payload_json = JSON.stringify(cleanLearningPayload(data.type || row.type, data.payload));
    delete data.payload;
  }
  if (!Object.keys(data).length) return serializeRow(table, row);
  if (!['classes', 'teaching_groups', 'course_sessions', 'attendance', 'learning_events'].includes(table)) data.updated_at = now();
  await run(`UPDATE ${table} SET ${Object.keys(data).map((key) => `${key} = ?`).join(',')} WHERE id = ?`, ...Object.values(data), id);
  const updated = await get(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (table === 'reminders') await syncReminderJobs(updated);
  if (table === 'assignments' && row.status !== 'published' && updated.status === 'published') {
    await notifyAssignmentPublished(user, updated, 'assignment.published', updated.updated_at);
  }
  await audit(user, 'update', table, id, data);
  return serializeRow(table, updated);
}

export async function deleteRow(table, id, user) {
  const config = configs[table];
  if (!config) throw new HttpError(404, '不支持的数据表');
  const row = await get(`SELECT * FROM ${table} WHERE id = ? AND tenant_id = ?`, id, user.tenantId);
  if (!row) throw new HttpError(404, '记录不存在');
  if (config.owner && row.owner_id !== user.id) throw new HttpError(403, '只能删除本人创建的数据');
  if (config.user && row.user_id !== user.id) throw new HttpError(403, '只能删除本人数据');
  if (table === 'questions' && !await canManageQuestion(user, id)) throw new HttpError(403, '无权删除该问题');
  if (config.teacher) {
    assertRole(user, ['teacher', 'admin']);
    await assertManagedRow(user, table, row);
  }
  await run(`DELETE FROM ${table} WHERE id = ?`, id);
  await audit(user, 'delete', table, id);
  return { id };
}

export async function createChatSession(user, { kind = 'qa', title = '新对话', courseId } = {}) {
  const resolvedCourseId = courseId || await defaultCourseId(user);
  if (resolvedCourseId) await assertCourseAccess(user, resolvedCourseId);
  const id = newId();
  await run(`INSERT INTO chat_sessions(id, tenant_id, course_id, user_id, kind, title)
    VALUES (?, ?, ?, ?, ?, ?)`, id, user.tenantId, resolvedCourseId, user.id, kind, title);
  return await get('SELECT * FROM chat_sessions WHERE id = ?', id);
}

export async function assertChatSession(user, sessionId) {
  const session = await get('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ? AND tenant_id = ?', sessionId, user.id, user.tenantId);
  if (!session) throw new HttpError(404, '对话不存在');
  return session;
}

export async function assertDebateRoundLimit(user, sessionId, maximum = 5) {
  const session = await assertChatSession(user, sessionId);
  if (session.kind !== 'debate') return;
  const row = await get(`SELECT COUNT(*)::int AS count FROM chat_messages
    WHERE tenant_id = ? AND session_id = ? AND role = 'user'`, user.tenantId, sessionId);
  if (Number(row?.count || 0) >= maximum) throw new HttpError(409, '本轮讨论已完成 5 轮，请切换辩题', 'DEBATE_ROUND_LIMIT');
}

export async function addChatMessage(user, sessionId, role, content, sources = [], thinking = '') {
  const session = await assertChatSession(user, sessionId);
  const id = newId();
  await run(`INSERT INTO chat_messages(id, tenant_id, session_id, role, content, sources_json, thinking) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  id, user.tenantId, sessionId, role, String(content || ''), JSON.stringify(sources), String(thinking || ''));
  await run("UPDATE chat_sessions SET updated_at = ? WHERE id = ?", now(), sessionId);
  return await get('SELECT * FROM chat_messages WHERE id = ?', id);
}

export async function chatHistory(user, sessionId) {
  const session = await get('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ? AND tenant_id = ?', sessionId, user.id, user.tenantId);
  if (!session) throw new HttpError(404, '对话不存在');
  return (await all('SELECT role, content, sources_json, thinking, created_at FROM chat_messages WHERE tenant_id = ? AND session_id = ? ORDER BY created_at, id', user.tenantId, sessionId))
    .map((row) => ({ role: row.role, content: row.content, sources: JSON.parse(row.sources_json || '[]'), thinking: row.thinking || '', created_at: row.created_at }));
}

export async function listChatSessions(user, { kind = '', limit = 30 } = {}) {
  const pageSize = Math.min(100, Math.max(1, Number(limit) || 30));
  const params = [user.tenantId, user.id];
  let filter = `s.tenant_id = ? AND s.user_id = ? AND EXISTS (
    SELECT 1 FROM chat_messages m WHERE m.tenant_id = s.tenant_id AND m.session_id = s.id)`;
  if (kind) { filter += ' AND s.kind = ?'; params.push(kind); }
  return (await all(`SELECT s.id, s.kind, s.title, s.course_id, s.created_at, s.updated_at,
      (SELECT COUNT(*)::int FROM chat_messages m WHERE m.tenant_id = s.tenant_id AND m.session_id = s.id) AS message_count
    FROM chat_sessions s WHERE ${filter} ORDER BY s.updated_at DESC, s.created_at DESC LIMIT ?`,
  ...params, pageSize)).map((row) => ({
    id: row.id, kind: row.kind, title: row.title || '课程问答', course_id: row.course_id || '',
    created_at: row.created_at, updated_at: row.updated_at,
    message_count: Number(row.message_count) || 0,
  }));
}

export async function updateChatSessionTitle(user, sessionId, title) {
  await assertChatSession(user, sessionId);
  const clean = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!clean) return;
  await run('UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND user_id = ?',
    clean, now(), sessionId, user.tenantId, user.id);
}

export async function rollCall(user, className) {
  assertRole(user, ['teacher', 'admin']);
  const courseIds = await teacherCourseIds(user);
  if (!courseIds.length) throw new HttpError(403, '当前账号没有课程');
  const rows = await all(`SELECT u.id, u.name, cm.student_no, c.code FROM class_members cm
    JOIN classes c ON c.id = cm.class_id AND c.tenant_id = cm.tenant_id
    JOIN users u ON u.id = cm.user_id AND u.tenant_id = c.tenant_id
      AND u.account_type = 'student' AND u.status = 'active'
    WHERE c.tenant_id = ? AND c.course_id IN (${courseIds.map(() => '?').join(',')}) AND c.name = ?
    ORDER BY cm.student_no`, user.tenantId, ...courseIds, className);
  if (!rows.length) throw new HttpError(404, '该班暂无学生名单');
  const pool = [...rows];
  const picked = [];
  const count = Math.min(5, pool.length);
  for (let index = 0; index < count; index += 1) picked.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  await audit(user, 'roll_call', 'classes', className, { picked: picked.map((row) => row.id) });
  return picked.map((row) => ({ id: row.id, n: row.name, s: row.student_no, c: row.code }));
}

export async function setTeachingGroupClass(user, groupId, classId, attach = true) {
  assertRole(user, ['teacher', 'admin']);
  const group = await get('SELECT * FROM teaching_groups WHERE id = ? AND tenant_id = ?', groupId, user.tenantId);
  if (!group) throw new HttpError(404, '教学组不存在');
  await assertCourseAccess(user, group.course_id);
  const cls = await get('SELECT * FROM classes WHERE id = ? AND tenant_id = ?', classId, user.tenantId);
  if (!cls || cls.course_id !== group.course_id) throw new HttpError(400, '班级不属于该课程');
  if (attach) await run('INSERT INTO teaching_group_classes(tenant_id, group_id, class_id, course_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', user.tenantId, groupId, classId, group.course_id);
  else await run('DELETE FROM teaching_group_classes WHERE group_id = ? AND class_id = ?', groupId, classId);
  await audit(user, attach ? 'attach_class' : 'detach_class', 'teaching_groups', groupId, { classId });
  return { ok: true };
}

export async function courseMembers(user, courseId) {
  assertRole(user, ['teacher', 'admin']);
  await assertCourseAccess(user, courseId);
  return await all(`SELECT u.id, u.name, u.email, cm.role, cm.user_id FROM course_members cm
    JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id
    WHERE cm.tenant_id = ? AND cm.course_id = ? AND (
      (cm.role = 'student' AND u.account_type = 'student') OR (cm.role IN ('teacher','ta') AND u.account_type = 'teacher')
    ) ORDER BY u.name`, user.tenantId, courseId);
}

export async function addCourseMember(user, courseId, payload) {
  assertRole(user, ['teacher', 'admin']);
  await assertCourseAccess(user, courseId);
  const target = payload.userId
    ? await get('SELECT * FROM users WHERE id = ? AND tenant_id = ?', payload.userId, user.tenantId)
    : await get('SELECT * FROM users WHERE tenant_id = ? AND lower(email) = lower(?)', user.tenantId, String(payload.email || '').trim());
  if (!target) throw new HttpError(404, '用户不存在');
  const role = ['teacher', 'student', 'ta'].includes(payload.role) ? payload.role : 'student';
  if ((role === 'teacher' || role === 'ta') && target.account_type !== 'teacher') {
    throw new HttpError(422, '该课程成员角色要求管理员发放的教师账号类型', 'ACCOUNT_TYPE_MISMATCH');
  }
  if (role === 'student' && target.account_type !== 'student') {
    throw new HttpError(422, '该课程成员角色要求管理员发放的学生账号类型', 'ACCOUNT_TYPE_MISMATCH');
  }
  return await transaction(async () => {
    const added = await run(`INSERT INTO course_members(tenant_id, course_id, user_id, role) VALUES (?, ?, ?, ?)
      ON CONFLICT DO NOTHING RETURNING user_id`, user.tenantId, courseId, target.id, role);
    if (role === 'student' && payload.classId) {
      const cls = await get('SELECT * FROM classes WHERE id = ? AND course_id = ? AND tenant_id = ?', payload.classId, courseId, user.tenantId);
      if (!cls) throw new HttpError(400, '班级不属于该课程');
      await run('INSERT INTO class_members(tenant_id, class_id, user_id, student_no, course_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', user.tenantId, payload.classId, target.id, payload.studentNo || '', courseId);
    }
    await audit(user, 'add_member', 'courses', courseId, { userId: target.id, role, classId: payload.classId || '' });
    if (added.changes) {
      const course = await get('SELECT name FROM courses WHERE id = ? AND tenant_id = ?', courseId, user.tenantId);
      const version = now();
      const roleLabel = { student: '学生', teacher: '教师', ta: '助教' }[role];
      await notify({
        tenantId: user.tenantId, userId: target.id,
        title: '您已加入课程', detail: `课程：${course?.name || ''}；角色：${roleLabel}。`,
        eventType: 'course_member.added', courseId, entityType: 'course_membership', entityId: courseId,
        href: role === 'student' ? '#/s-home' : '#/t-home',
        dedupeKey: `course-member:${courseId}:added:v${version}`,
      });
    }
    return await courseMembers(user, courseId);
  });
}

export async function removeCourseMember(user, courseId, userId) {
  assertRole(user, ['teacher', 'admin']);
  await assertCourseAccess(user, courseId);
  return await transaction(async () => {
    const removed = await run(`DELETE FROM course_members WHERE tenant_id = ? AND course_id = ? AND user_id = ?
      RETURNING user_id`, user.tenantId, courseId, userId);
    if (removed.changes) {
      await run('DELETE FROM class_members WHERE tenant_id = ? AND user_id = ? AND class_id IN (SELECT id FROM classes WHERE tenant_id = ? AND course_id = ?)', user.tenantId, userId, user.tenantId, courseId);
      const course = await get('SELECT name FROM courses WHERE id = ? AND tenant_id = ?', courseId, user.tenantId);
      const version = now();
      await notify({
        tenantId: user.tenantId, userId,
        title: '您的课程成员关系已移除', detail: `您已从课程“${course?.name || ''}”移除。`,
        eventType: 'course_member.removed', courseId, entityType: 'course_membership', entityId: courseId,
        href: '#/s-home', dedupeKey: `course-member:${courseId}:removed:v${version}`,
      });
    }
    await audit(user, 'remove_member', 'courses', courseId, { userId });
    return { ok: true };
  });
}

export async function classMembers(user, classId) {
  assertRole(user, ['teacher', 'admin']);
  const cls = await get('SELECT * FROM classes WHERE id = ? AND tenant_id = ?', classId, user.tenantId);
  if (!cls) throw new HttpError(404, '班级不存在');
  await assertCourseAccess(user, cls.course_id);
  return await all(`SELECT u.id, u.name, u.email, COALESCE(NULLIF(cm.student_no, ''), NULLIF(u.student_no, '')) AS student_no FROM class_members cm
    JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id
    WHERE cm.tenant_id = ? AND cm.class_id = ? AND u.account_type = 'student' AND u.status = 'active'
    ORDER BY cm.student_no, u.name`, user.tenantId, classId);
}

export async function calendarEvents(user, from, to) {
  const courseIds = await accessibleCourseIds(user);
  if (!courseIds.length) return [];
  const scope = courseIds.map(() => '?').join(',');
  const params = [user.tenantId, ...courseIds, from, to];
  const sessions = await all(`SELECT s.id, 'session' AS kind, s.course_id, s.class_id, s.starts_at AS start_at, s.ends_at,
    COALESCE(c.name, s.location, '课程') AS title, s.type,
    COALESCE(
      (SELECT json_agg(cls.name ORDER BY cls.code)
       FROM teaching_group_classes tgc JOIN classes cls ON cls.id = tgc.class_id AND cls.tenant_id = tgc.tenant_id
       WHERE tgc.tenant_id = s.tenant_id AND tgc.group_id = s.group_id),
      CASE WHEN c.name IS NOT NULL THEN json_build_array(c.name) END
    ) AS class_names
    FROM course_sessions s LEFT JOIN classes c ON c.id = s.class_id
    LEFT JOIN teaching_groups g ON g.id = s.group_id
    WHERE s.tenant_id = ? AND s.course_id IN (${scope}) AND s.starts_at >= ? AND s.starts_at <= ?`, ...params);
  const exams = await all(`SELECT id, 'exam' AS kind, course_id, class_id, exam_at AS start_at, '' AS ends_at, label AS title, 'exam' AS type
    FROM exams WHERE tenant_id = ? AND course_id IN (${scope}) AND exam_at >= ? AND exam_at <= ?`, ...params);
  const reminders = await all(`SELECT id, 'reminder' AS kind, course_id, NULL AS class_id, schedule AS start_at, '' AS ends_at, title, kind AS type
    FROM reminders WHERE tenant_id = ? AND course_id IN (${scope}) AND kind = 'calendar' AND schedule >= ? AND schedule <= ?`, ...params);
  return [...sessions, ...exams, ...reminders].sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)));
}

async function notifyNewRemedialTasks(tenantId, courseId, sessionId, detail, tasks) {
  if (!tasks.length) return;
  const users = await all('SELECT id, notification_preferences_json FROM users WHERE tenant_id = ? AND id = ANY(?::text[])', tenantId, tasks.map((task) => task.student_user_id));
  const preferences = new Map(users.map((row) => [row.id, parseJson(row.notification_preferences_json, {})]));
  for (const task of tasks) {
    const settings = preferences.get(task.student_user_id);
    if (settings?.enabled === false || settings?.practice === false) continue;
    await notify({
      tenantId, userId: task.student_user_id,
      title: '新增缺课补学任务', detail, eventType: 'remedial.assigned', courseId,
      entityType: 'remedial_task', entityId: task.id, href: `#/s-learning?course=${encodeURIComponent(courseId)}&session=${encodeURIComponent(sessionId)}&task=${encodeURIComponent(task.id)}&tab=remedial`,
      dedupeKey: `remedial-task:${task.id}:v${task.notification_version}`,
    });
  }
}
async function resolveAttendanceSession(user, courseId, classId, date, payload, { dateFromSession = false } = {}) {
  if (payload.attendanceId) {
    const existing = await get(`SELECT * FROM attendance WHERE id = ? AND tenant_id = ? AND course_id = ? AND class_id = ?`, payload.attendanceId, user.tenantId, courseId, classId);
    if (!existing) throw new HttpError(404, '考勤场次不存在', 'ATTENDANCE_NOT_FOUND');
    if (existing.course_session_id) return await get('SELECT s.*, t.timezone FROM course_sessions s JOIN tenants t ON t.id = s.tenant_id WHERE s.id = ? AND s.tenant_id = ?', existing.course_session_id, user.tenantId);
  }
  if (payload.courseSessionId) {
    const session = await courseSession(user, courseId, payload.courseSessionId);
    if (!dateFromSession && isoDateInZone(session.starts_at, session.timezone || 'Asia/Shanghai') !== date) {
      throw new HttpError(422, '考勤日期必须与所选课次在学校时区的日期一致', 'ATTENDANCE_DATE_MISMATCH');
    }
    return session;
  }
  if (payload.startedAt) {
    const start = new Date(payload.startedAt);
    if (Number.isNaN(start.getTime())) throw new HttpError(400, 'startedAt 格式无效', 'INVALID_DATETIME');
    const candidates = await all(`SELECT DISTINCT s.*, t.timezone FROM course_sessions s JOIN tenants t ON t.id = s.tenant_id
      LEFT JOIN teaching_group_classes tgc ON tgc.group_id = s.group_id
      WHERE s.tenant_id = ? AND s.course_id = ? AND (s.class_id = ? OR tgc.class_id = ?)
        AND s.starts_at = ?`, user.tenantId, courseId, classId, classId, start.toISOString());
    if (candidates.length === 1) return candidates[0];
    throw new HttpError(409, '无法唯一确定考勤课次，请提供 courseSessionId', 'COURSE_SESSION_REQUIRED');
  }
  const candidates = await all(`SELECT DISTINCT s.*, t.timezone FROM course_sessions s JOIN tenants t ON t.id = s.tenant_id
    LEFT JOIN teaching_group_classes tgc ON tgc.group_id = s.group_id
    WHERE s.tenant_id = ? AND s.course_id = ? AND (s.class_id = ? OR tgc.class_id = ?)
    ORDER BY s.starts_at, s.id`, user.tenantId, courseId, classId, classId);
  const matchingDate = candidates.filter((session) => isoDateInZone(session.starts_at, session.timezone || 'Asia/Shanghai') === date);
  if (matchingDate.length === 1) return matchingDate[0];
  throw new HttpError(409, '无法唯一确定考勤课次，请选择具体课次后重试', 'COURSE_SESSION_REQUIRED');
}

const attendanceStatuses = new Set(['unknown', 'present', 'late', 'leave', 'absent']);
const unfinishedRemedialStatuses = Object.freeze(['pending', 'in_progress', 'overdue', 'submitted']);
const unfinishedRemedialStatusSql = unfinishedRemedialStatuses.map(() => '?').join(',');

async function readClassAttendance(session, classId, studentId = null) {
  // Keep an empty authorized class distinguishable from an out-of-scope class.
  const rows = await all(`SELECT cl.name AS class_name, c.name AS course_name,
      roster.user_id AS student_id, roster.student_no, roster.student_name,
      ar.id AS record_id, ar.status, ar.remark, ar.updated_at
    FROM classes cl JOIN courses c ON c.id = cl.course_id AND c.tenant_id = cl.tenant_id
    JOIN course_sessions cs ON cs.tenant_id = cl.tenant_id AND cs.course_id = cl.course_id AND cs.id = ?
    LEFT JOIN LATERAL (
      SELECT cm.user_id, COALESCE(NULLIF(cm.student_no, ''), NULLIF(u.student_no, '')) AS student_no, u.name AS student_name FROM class_members cm
      JOIN users u ON u.id = cm.user_id AND u.tenant_id = cl.tenant_id AND u.status = 'active' AND u.account_type = 'student'
      WHERE cm.class_id = cl.id AND (?::text IS NULL OR cm.user_id = ?)
    ) roster ON true
    LEFT JOIN attendance a ON a.tenant_id = cl.tenant_id AND a.course_id = cl.course_id AND a.class_id = cl.id AND a.course_session_id = cs.id
    LEFT JOIN attendance_records ar ON ar.attendance_id = a.id AND ar.tenant_id = cl.tenant_id
      AND ar.course_id = cl.course_id AND ar.class_id = cl.id AND ar.course_session_id = cs.id AND ar.user_id = roster.user_id
    WHERE cl.tenant_id = ? AND cl.id = ? AND (
      cl.id = cs.class_id OR (cs.class_id IS NULL AND (cs.group_id IS NULL OR EXISTS (
        SELECT 1 FROM teaching_group_classes WHERE group_id = cs.group_id AND class_id = cl.id
      )))
    ) ORDER BY roster.student_no, roster.user_id`, session.id, studentId, studentId, session.tenant_id, classId);
  if (!rows.length) throw new HttpError(422, 'classId 不属于该课次', 'SESSION_CLASS_MISMATCH');
  return { className: rows[0].class_name, courseName: rows[0].course_name, rows: rows.filter((row) => row.student_id !== null) };
}

function attendanceDto(sessionId, classId, rows) {
  const summary = Object.fromEntries([...attendanceStatuses].map((status) => [status, 0]));
  const records = rows.map((row) => {
    const status = row.status || 'unknown';
    summary[status] += 1;
    return { studentId: row.student_id, studentName: row.student_name, studentNo: row.student_no,
      status, remark: row.remark || '', updatedAt: isoTime(row.updated_at) };
  });
  return { courseSessionId: sessionId, classId, records, summary };
}

export async function listSessionAttendance(user, courseId, sessionId, classId) {
  if (typeof classId !== 'string' || !classId.trim()) throw new HttpError(400, 'classId 必填', 'ATTENDANCE_SCOPE_REQUIRED');
  const session = await courseSession(user, courseId, sessionId);
  const manages = (user.accountType === 'teacher' || user.accountType === 'admin') && (await teacherCourseIds(user)).includes(courseId);
  if (!manages && user.accountType !== 'student') throw new HttpError(403, '无权读取该课程考勤', 'FORBIDDEN');
  const { rows } = await readClassAttendance(session, classId, manages ? null : user.id);
  if (!manages && !rows.length) throw new HttpError(403, '不是该班级的学生', 'FORBIDDEN');
  return attendanceDto(sessionId, classId, rows);
}

export async function saveSessionAttendance(user, courseId, sessionId, payload) {
  return await saveAttendance(user, { courseId, courseSessionId: sessionId, classId: payload?.classId, records: payload?.records },
    { sessionDto: true, notifyChanges: payload?.notifyChanges !== false });
}

async function remedialCoursewareResources(tenantId, courseId) {
  const courseRows = await all(`SELECT DISTINCT ON (d.id) d.id AS document_id, d.title AS document_title,
      d.version, p.id AS passage_id, COALESCE(p.chapter_code, p.chapter, '') AS chapter_code, p.chapter
    FROM knowledge_documents d
    JOIN knowledge_passages p ON p.document_id = d.id AND p.tenant_id = d.tenant_id
    WHERE d.tenant_id = ? AND d.course_id = ? AND d.source_type = 'courseware' AND d.status = 'active'
    ORDER BY d.id, p.chunk_index`, tenantId, courseId);
  const courseResources = courseRows
    .sort((a, b) => Number(a.chapter_code) - Number(b.chapter_code)
      || String(a.chapter_code || '').localeCompare(String(b.chapter_code || ''))
      || String(a.chapter || '').localeCompare(String(b.chapter || '')))
    .slice(0, 20)
    .map((row, index) => ({
      kind: 'knowledge', id: row.passage_id,
      version: row.version || '',
      label: row.document_title || row.chapter || '课程课件',
      sortOrder: index,
    }));
  if (courseResources.length) return courseResources;
  const library = publicKnowledgeLibrary();
  const documents = new Map();
  for (const passage of library.passages) {
    if (passage.sourceType !== 'courseware' || documents.has(passage.documentId)) continue;
    documents.set(passage.documentId, passage);
  }
  return [...documents.values()]
    .sort((a, b) => Number(a.ch ?? a.code ?? 0) - Number(b.ch ?? b.code ?? 0)
      || String(a.code || '').localeCompare(String(b.code || '')))
    .slice(0, 20)
    .map((passage, index) => ({
      kind: 'knowledge', id: passage.id,
      version: passage.documentVersion || library.documents.get(passage.documentId)?.version || '',
      label: passage.documentTitle || passage.title || '课程课件',
      sortOrder: index,
    }));
}

function attendanceDetailDto(row, records) {
  return {
    id: row.id, date: row.date, courseId: row.course_id, classId: row.class_id,
    className: row.class_name || '', courseName: row.course_name || '',
    expected: Number(row.expected) || 0, present: Number(row.present) || 0,
    absentIds: row.absent_ids || '', remark: row.remark || '', sourceFile: row.source_file || '',
    records,
  };
}

async function assertAttendanceManager(user, row) {
  assertRole(user, ['teacher', 'admin']);
  await assertCourseAccess(user, row.course_id);
  if (user.accountType !== 'admin' && !(await teacherCourseIds(user)).includes(row.course_id)) {
    throw new HttpError(403, '无权管理该课程', 'FORBIDDEN');
  }
}

async function attendanceRecords(attendanceId, tenantId) {
  return await all(`SELECT ar.user_id AS "userId", ar.status, ar.remark, u.name AS "studentName",
      COALESCE(NULLIF(cm.student_no,''), u.student_no) AS "studentNo"
    FROM attendance_records ar
    JOIN users u ON u.id = ar.user_id AND u.tenant_id = ar.tenant_id
    LEFT JOIN class_members cm ON cm.class_id = ar.class_id AND cm.user_id = ar.user_id
    WHERE ar.attendance_id = ? AND ar.tenant_id = ?
    ORDER BY "studentNo", "studentName"`, attendanceId, tenantId);
}

export async function attendanceDetail(user, attendanceId) {
  const row = await get('SELECT * FROM attendance WHERE id = ? AND tenant_id = ?', attendanceId, user.tenantId);
  if (!row) throw new HttpError(404, '考勤记录不存在', 'ATTENDANCE_NOT_FOUND');
  await assertAttendanceManager(user, row);
  return attendanceDetailDto(row, await attendanceRecords(row.id, user.tenantId));
}

export async function correctAttendance(user, attendanceId, payload = {}) {
  const row = await get('SELECT * FROM attendance WHERE id = ? AND tenant_id = ?', attendanceId, user.tenantId);
  if (!row) throw new HttpError(404, '考勤记录不存在', 'ATTENDANCE_NOT_FOUND');
  await assertAttendanceManager(user, row);
  const records = Array.isArray(payload.records) ? payload.records : null;
  if (records && records.length > 1000) throw new HttpError(422, '逐人状态最多 1000 项', 'INVALID_ATTENDANCE_RECORDS');
  const remark = String(payload.remark ?? row.remark ?? '').slice(0, 1000);
  return await transaction(async () => {
    let expected = Number(row.expected) || 0;
    let present = Number(row.present) || 0;
    let absentIds = row.absent_ids || '';
    if (records) {
      const roster = new Map((await all(`SELECT user_id FROM class_members WHERE tenant_id = ? AND class_id = ?`,
        user.tenantId, row.class_id)).map((item) => [item.user_id, true]));
      for (const record of records) {
        const userId = String(record?.userId || '');
        if (!userId || !roster.has(userId)) throw new HttpError(422, '逐人状态包含不属于该班级的学生', 'INVALID_ATTENDANCE_STUDENT');
        if (!attendanceStatuses.has(record.status)) throw new HttpError(422, '考勤状态无效', 'INVALID_ATTENDANCE_STATUS');
      }
      const checkedAt = now();
      await run(`INSERT INTO attendance_records AS ar(id, tenant_id, attendance_id, course_id, class_id, course_session_id,
          user_id, status, remark, recorded_by, checked_at, created_at, updated_at)
        SELECT item.id, ?, ?, ?, ?, ?, item.user_id, item.status, item.remark, ?, ?::text, ?, ?
        FROM jsonb_to_recordset(?::jsonb) AS item(id text, user_id text, status text, remark text)
        ON CONFLICT(attendance_id, user_id) DO UPDATE SET status = excluded.status, remark = excluded.remark,
          recorded_by = excluded.recorded_by, checked_at = excluded.checked_at, updated_at = excluded.updated_at`,
      user.tenantId, row.id, row.course_id, row.class_id, row.course_session_id || null, user.id, checkedAt, checkedAt, checkedAt,
      JSON.stringify(records.map((record) => ({
        id: newId(), user_id: String(record.userId), status: record.status,
        remark: String(record.remark || '').slice(0, 1000),
      }))));
      const allRecords = await all('SELECT user_id, status FROM attendance_records WHERE attendance_id = ? AND tenant_id = ?',
        row.id, user.tenantId);
      const requestedExpected = Number(payload.expected);
      expected = Number.isInteger(requestedExpected) && requestedExpected >= 0 ? requestedExpected : (Number(row.expected) || allRecords.length);
      present = allRecords.filter((item) => item.status === 'present' || item.status === 'late').length;
      absentIds = allRecords.filter((item) => item.status === 'absent').map((item) => item.user_id).join('、');
      if (present > expected) expected = present;
    } else {
      expected = Number(payload.expected);
      present = Number(payload.present);
      if (!Number.isInteger(expected) || expected < 0 || expected > 10000) throw new HttpError(422, '应到人数无效', 'INVALID_ATTENDANCE_EXPECTED');
      if (!Number.isInteger(present) || present < 0 || present > expected) throw new HttpError(422, '实到人数必须在 0 到应到人数之间', 'INVALID_ATTENDANCE_PRESENT');
    }
    await run(`UPDATE attendance SET expected = ?, present = ?, absent_ids = ?, remark = ?
      WHERE id = ? AND tenant_id = ?`, expected, present, absentIds, remark, row.id, user.tenantId);
    await audit(user, 'update', 'attendance', row.id, { expected, present, remark, records: records ? records.length : 0 });
    const updated = await get('SELECT * FROM attendance WHERE id = ? AND tenant_id = ?', row.id, user.tenantId);
    return attendanceDetailDto(updated, await attendanceRecords(row.id, user.tenantId));
  });
}

export async function saveAttendance(user, payload, { sessionDto = false, notifyChanges = true } = {}) {
  assertRole(user, ['teacher', 'admin']);
  const courseId = payload.courseId || await defaultCourseId(user);
  const classId = payload.classId;
  if (!courseId || typeof classId !== 'string' || !classId.trim()) throw new HttpError(400, '课程和班级不能为空', 'ATTENDANCE_SCOPE_REQUIRED');
  await assertCourseAccess(user, courseId);
  if (!(await teacherCourseIds(user)).includes(courseId)) throw new HttpError(403, '无权管理该课程', 'FORBIDDEN');
  const session = await resolveAttendanceSession(user, courseId, classId, String(payload.date || '').slice(0, 10), payload, { dateFromSession: sessionDto });
  if (!session || session.course_id !== courseId) throw new HttpError(409, '考勤课次与课程不匹配', 'SESSION_SCOPE_MISMATCH');
  const date = isoDateInZone(session.starts_at, session.timezone || 'Asia/Shanghai');
  if (payload.date && /^\d{4}-\d{2}-\d{2}$/.test(String(payload.date)) && String(payload.date) !== date) {
    throw new HttpError(422, `考勤日期须与课次日期 ${date} 一致`, 'SESSION_DATE_MISMATCH');
  }
  if (!Array.isArray(payload.records) || payload.records.length > 1000) throw new HttpError(422, 'records 必须是最多 1000 项的数组', 'INVALID_ATTENDANCE_RECORDS');
  const tenantId = user.tenantId;
  return await transaction(async () => {
    // A remedial task is unique per student/session, including where class rosters overlap.
    await run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', JSON.stringify(['attendance', tenantId, session.id]));
    const roster = await readClassAttendance(session, classId);
    const rosterIds = new Set(roster.rows.map((row) => row.student_id));
    const previousStatuses = new Map(roster.rows.map((row) => [row.student_id, row.status || 'unknown']));
    const supplied = new Map();
    for (const row of payload.records) {
      const studentId = sessionDto ? row?.studentId : (row?.studentId || row?.userId);
      if (!rosterIds.has(studentId)) throw new HttpError(422, 'records 包含不属于该班级课次的学生', 'INVALID_ATTENDANCE_STUDENT');
      if (supplied.has(studentId)) throw new HttpError(422, '同一学生不能重复签到', 'DUPLICATE_ATTENDANCE_STUDENT');
      if (!attendanceStatuses.has(row.status)) throw new HttpError(422, '签到状态无效', 'INVALID_ATTENDANCE_STATUS');
      supplied.set(studentId, { status: row.status, remark: String(row.remark || '').slice(0, 1000) });
    }
    if (sessionDto && supplied.size !== rosterIds.size) throw new HttpError(422, 'records 必须恰好包含当前班级的每名学生', 'INCOMPLETE_ATTENDANCE_SNAPSHOT');
    const snapshot = roster.rows.map((row) => ({ id: newId(), student_id: row.student_id, ...(supplied.get(row.student_id) ?? { status: 'unknown', remark: '' }) }));
    const present = snapshot.filter((row) => row.status === 'present' || row.status === 'late').length;
    const absent = snapshot.filter((row) => row.status === 'absent').map((row) => row.student_id);
    const remark = String(payload.remark || '').slice(0, 1000);
    const current = await get(`SELECT * FROM attendance WHERE tenant_id = ? AND course_id = ? AND class_id = ? AND course_session_id = ? FOR UPDATE`, tenantId, courseId, classId, session.id);
    const id = current?.id || newId();
    let aggregateChanged = false;
    if (!current) {
      await run(`INSERT INTO attendance(id, tenant_id, course_id, class_id, course_session_id, date, class_name, course_name, expected, present, absent_ids, remark, source_session_key)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, tenantId, courseId, classId, session.id, date, roster.className, roster.courseName, rosterIds.size, present, absent.join('、'), remark, session.id);
      aggregateChanged = true;
    } else {
      const changed = await run(`UPDATE attendance SET date = ?, expected = ?, present = ?, absent_ids = ?, remark = ?, course_name = ?, class_name = ?, source_session_key = ?
        WHERE id = ? AND tenant_id = ? AND (date, expected, present, absent_ids, remark, course_name, class_name, source_session_key)
          IS DISTINCT FROM (?, ?, ?, ?, ?, ?, ?, ?)`, date, rosterIds.size, present, absent.join('、'), remark, roster.courseName, roster.className, session.id, id, tenantId,
      date, rosterIds.size, present, absent.join('、'), remark, roster.courseName, roster.className, session.id);
      aggregateChanged = Boolean(changed.changes);
    }
    const checkedAt = now();
    const changed = await all(`INSERT INTO attendance_records AS ar(id, tenant_id, attendance_id, course_id, class_id, course_session_id,
        user_id, status, remark, recorded_by, checked_at, created_at, updated_at)
      SELECT item.id, ?, ?, ?, ?, ?, item.student_id, item.status, item.remark, ?,
        CASE WHEN item.status <> 'unknown' THEN ?::text END, ?, ?
      FROM jsonb_to_recordset(?::jsonb) AS item(id text, student_id text, status text, remark text)
      ON CONFLICT(attendance_id, user_id) DO UPDATE SET status = excluded.status, remark = excluded.remark,
        recorded_by = excluded.recorded_by, course_session_id = excluded.course_session_id,
        checked_at = excluded.checked_at, updated_at = excluded.updated_at
      WHERE (ar.status, ar.remark, ar.course_session_id) IS DISTINCT FROM (excluded.status, excluded.remark, excluded.course_session_id)
      RETURNING id, user_id, status, updated_at`, tenantId, id, courseId, classId, session.id, user.id, checkedAt, checkedAt, checkedAt, JSON.stringify(snapshot));
    const statusChanges = changed.filter((row) => row.status !== previousStatuses.get(row.user_id));
    // Looking across linked class snapshots avoids duplicate tasks or premature cancellation in a combined session.
    const absences = await all(`SELECT DISTINCT ON (ar.user_id) ar.id AS record_id, ar.user_id AS student_id
      FROM attendance_records ar JOIN attendance a ON a.id = ar.attendance_id AND a.tenant_id = ar.tenant_id
        AND a.course_id = ar.course_id AND a.class_id = ar.class_id AND a.course_session_id = ar.course_session_id
      JOIN class_members cm ON cm.class_id = ar.class_id AND cm.user_id = ar.user_id
      JOIN course_sessions cs ON cs.id = a.course_session_id AND cs.tenant_id = a.tenant_id
      WHERE ar.tenant_id = ? AND ar.course_id = ? AND ar.course_session_id = ? AND ar.status = 'absent'
        AND ar.user_id = ANY(?::text[]) AND (ar.class_id = cs.class_id OR (cs.class_id IS NULL AND (
          cs.group_id IS NULL OR EXISTS (SELECT 1 FROM teaching_group_classes WHERE group_id = cs.group_id AND class_id = ar.class_id)
        ))) ORDER BY ar.user_id, ar.class_id, ar.id`, tenantId, courseId, session.id, [...rosterIds]);
    const absenceRows = absences.map((row) => ({ ...row, id: newId() }));
    const created = await all(`INSERT INTO remedial_tasks(id, tenant_id, course_id, course_session_id, attendance_record_id, student_user_id, created_by)
      SELECT item.id, ?, ?, ?, item.record_id, item.student_id, ?
      FROM jsonb_to_recordset(?::jsonb) AS item(id text, record_id text, student_id text)
      ON CONFLICT (tenant_id, course_session_id, student_user_id) DO NOTHING
      RETURNING id, student_user_id, notification_version`, tenantId, courseId, session.id, user.id, JSON.stringify(absenceRows));
    const renewed = await all(`UPDATE remedial_tasks rt SET status = 'pending', notification_version = notification_version + 1,
        attendance_record_id = item.record_id, completed_at = NULL, updated_at = now()
      FROM jsonb_to_recordset(?::jsonb) AS item(record_id text, student_id text)
      WHERE rt.tenant_id = ? AND rt.course_id = ? AND rt.course_session_id = ? AND rt.student_user_id = item.student_id
        AND rt.status = 'cancelled' RETURNING rt.id, rt.student_user_id, rt.notification_version`, JSON.stringify(absenceRows), tenantId, courseId, session.id);
    const absentInSession = new Set(absenceRows.map((row) => row.student_id));
    // Correcting attendance cancels every unfinished task, including evidence awaiting review.
    const cancelled = await all(`UPDATE remedial_tasks SET status = 'cancelled', completed_at = NULL, updated_at = now()
      WHERE tenant_id = ? AND course_id = ? AND course_session_id = ? AND student_user_id = ANY(?::text[])
        AND status IN (${unfinishedRemedialStatusSql})
      RETURNING id, student_user_id, status, updated_at`, tenantId, courseId, session.id,
    [...rosterIds].filter((studentId) => !absentInSession.has(studentId)), ...unfinishedRemedialStatuses);
    const courseware = [...created, ...renewed].length ? await remedialCoursewareResources(tenantId, courseId) : [];
    for (const task of [...created, ...renewed]) {
      for (const resource of courseware) {
        await run(`INSERT INTO remedial_task_resources(id, tenant_id, task_id, resource_kind, resource_id, resource_version, label, sort_order)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (task_id, resource_kind, resource_id, resource_version) DO NOTHING`,
        newId(), tenantId, task.id, resource.kind, resource.id, resource.version, resource.label, resource.sortOrder);
      }
    }
    const remedialDispatch = { created: created.length, renewed: renewed.length, cancelled: cancelled.length };
    const sessionLabel = localDateTime(session.starts_at, session.timezone || 'Asia/Shanghai').replace(',', '').slice(0, 16);
    await notifyNewRemedialTasks(tenantId, courseId, session.id, `${roster.courseName} · ${sessionLabel} · 请完成补学任务并提交学习证据。`, [...created, ...renewed]);
    for (const task of cancelled) {
      await notify({
        tenantId, userId: task.student_user_id,
        title: '补学任务已取消', detail: '出勤已更正，补学任务已取消。',
        eventType: 'remedial.cancelled', courseId, entityType: 'remedial_task', entityId: task.id,
        href: `#/s-learning?course=${encodeURIComponent(courseId)}&session=${encodeURIComponent(session.id)}&task=${encodeURIComponent(task.id)}&tab=remedial`,
        dedupeKey: `remedial:${task.id}:cancelled:v${isoTime(task.updated_at)}`,
      });
    }
    if (notifyChanges) {
      for (const row of statusChanges) {
        await notify({
          tenantId, userId: row.user_id,
          title: '考勤状态已更新', detail: attendanceStatusLabels[row.status],
          eventType: 'attendance.changed', courseId, entityType: 'attendance_record', entityId: row.id,
          href: `#/s-preview?course=${encodeURIComponent(courseId)}&session=${encodeURIComponent(session.id)}`,
          dedupeKey: `attendance:${row.id}:${row.status}:v${isoTime(row.updated_at)}`,
        });
      }
    }
    if (changed.length) {
      const events = changed.map((row) => ({ id: newId(), user_id: row.user_id,
        payload_json: JSON.stringify({ attendanceId: id, courseSessionId: session.id, classId, status: row.status }) }));
      await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, payload_json, created_at)
        SELECT item.id, ?, ?, item.user_id, 'attendance', item.payload_json, ?
        FROM jsonb_to_recordset(?::jsonb) AS item(id text, user_id text, payload_json text)`, tenantId, courseId, checkedAt, JSON.stringify(events));
    }
    if (aggregateChanged || changed.length || Object.values(remedialDispatch).some(Boolean)) {
      await audit(user, 'save_attendance', 'attendance', id, { classId, courseSessionId: session.id, date, count: snapshot.length, remedialDispatch });
    }
    if (sessionDto) {
      const records = await readClassAttendance(session, classId);
      return { ...attendanceDto(session.id, classId, records.rows), remedialDispatch };
    }
    return await get('SELECT * FROM attendance WHERE tenant_id = ? AND id = ?', tenantId, id);
  });
}
export async function notifications(user) {
  return await all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', user.id);
}

export async function markNotificationRead(user, id) {
  const row = await get('SELECT * FROM notifications WHERE id = ? AND user_id = ?', id, user.id);
  if (!row) throw new HttpError(404, '通知不存在');
  await run("UPDATE notifications SET read_at = ? WHERE id = ?", now(), id);
  return await get('SELECT * FROM notifications WHERE id = ?', id);
}

export async function submitAssignment(user, assignmentId, content) {
  if (user?.accountType !== 'student') throw new HttpError(403, '只有学生可提交作业', 'FORBIDDEN');
  const assignment = await get('SELECT * FROM assignments WHERE id = ? AND tenant_id = ?', assignmentId, user.tenantId);
  if (!assignment) throw new HttpError(404, '实践任务不存在');
  if (assignment.status !== 'published') throw new HttpError(409, '实践任务尚未发布', 'ASSIGNMENT_NOT_PUBLISHED');
  if (!(await accessibleCourseIds(user)).includes(assignment.course_id)) throw new HttpError(403, '无权提交该课程任务');
  if (assignment.class_id && !await get(`SELECT 1 FROM class_members cm
    JOIN classes cls ON cls.id = cm.class_id AND cls.tenant_id = cm.tenant_id AND cls.course_id = ?
    WHERE cm.tenant_id = ? AND cm.class_id = ? AND cm.user_id = ?`, assignment.course_id, user.tenantId, assignment.class_id, user.id)) {
    throw new HttpError(403, '当前账号不在该任务班级');
  }
  const normalizedContent = String(content || '');
  let submissionId;
  await transaction(async () => {
    await run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', `submission:${user.tenantId}:${assignmentId}:${user.id}`);
    const existing = await get(`SELECT * FROM submissions
      WHERE tenant_id = ? AND assignment_id = ? AND user_id = ? FOR UPDATE`, user.tenantId, assignmentId, user.id);
    const revision = Number(existing?.revision || 0) + 1;
    const submittedAt = now();
    submissionId = existing?.id || `submission-${assignmentId}-${user.id}`;
    await run(`INSERT INTO submissions(id, tenant_id, assignment_id, user_id, content, status, revision, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'submitted', ?, ?, ?)
      ON CONFLICT(assignment_id, user_id) DO UPDATE SET content = excluded.content, status = 'submitted', revision = excluded.revision, updated_at = excluded.updated_at`,
    submissionId, user.tenantId, assignmentId, user.id, normalizedContent, revision, existing?.created_at || submittedAt, submittedAt);
    await run(`INSERT INTO content_revisions(id, tenant_id, entity_type, entity_id, revision, content_json, created_by, created_at)
      VALUES (?, ?, 'submission', ?, ?, ?, ?, ?)`, newId(), user.tenantId, submissionId, revision,
    JSON.stringify({ content: normalizedContent, submittedAt }), user.id, submittedAt);
    await addLearningEvent(user, assignment.course_id, 'practice', assignment.chapter || '', { assignmentId, submissionId, revision });
    await audit(user, 'submit', 'submissions', submissionId, { assignmentId, revision });
    const teachers = await courseTeacherRecipients(user.tenantId, assignment.course_id);
    await notifyRecipients(user.tenantId, teachers, {
      title: '作业有新提交',
      detail: `学生${user.name ? ` ${user.name}` : ''}提交了《${assignment.title}》第 ${revision} 版。`,
      eventType: 'assignment.submitted', courseId: assignment.course_id,
      entityType: 'submission', entityId: submissionId,
      href: `#/t-practice?course=${encodeURIComponent(assignment.course_id)}&submission=${encodeURIComponent(submissionId)}`,
      dedupeKey: `submission:${submissionId}:submitted:v${revision}`,
    });
  });
  return await get('SELECT * FROM submissions WHERE id = ? AND tenant_id = ?', submissionId, user.tenantId);
}

export async function listSubmissionRevisions(user, submissionId) {
  const row = await get(`SELECT sub.*, a.course_id FROM submissions sub JOIN assignments a ON a.id = sub.assignment_id WHERE sub.id = ?`, submissionId);
  if (!row) throw new HttpError(404, '提交记录不存在');
  if (row.user_id !== user.id && !(await teacherCourseIds(user)).includes(row.course_id)) throw new HttpError(403, '无权查看提交版本');
  return (await all('SELECT * FROM content_revisions WHERE entity_type = ? AND entity_id = ? ORDER BY revision DESC', 'submission', submissionId))
    .map((item) => ({ ...item, content: parseJson(item.content_json, {}) }));
}

export async function finalizeSubmission(user, submissionId, { score, feedback = '', publish = false }) {
  assertRole(user, ['teacher', 'admin']);
  const row = await get(`SELECT sub.*, a.course_id, a.title FROM submissions sub
    JOIN assignments a ON a.id = sub.assignment_id AND a.tenant_id = sub.tenant_id
    WHERE sub.id = ? AND sub.tenant_id = ?`, submissionId, user.tenantId);
  if (!row) throw new HttpError(404, '提交记录不存在');
  if (!(await teacherCourseIds(user)).includes(row.course_id)) throw new HttpError(403, '无权验收该课程提交');
  if (score === undefined || score === null || String(score).trim() === '') throw new HttpError(400, '分数不能为空');
  const finalScore = Math.max(0, Math.min(100, Number(score)));
  if (!Number.isFinite(finalScore)) throw new HttpError(400, '分数必须为 0-100');
  const shouldPublish = publish === true;
  const reviewedAt = now();
  const review = { ...parseJson(row.review_json, {}), teacherReview: { score: finalScore, feedback: String(feedback || ''), reviewedAt, published: shouldPublish } };
  await transaction(async () => {
    await run(`UPDATE submissions SET score = ?, feedback = ?, review_json = ?, reviewed_by = ?, reviewed_at = ?, published_at = ?, status = 'reviewed', updated_at = ?
      WHERE id = ? AND tenant_id = ?`, finalScore, String(feedback || ''), JSON.stringify(review), user.id, reviewedAt, shouldPublish ? reviewedAt : null, reviewedAt, submissionId, user.tenantId);
    await run('DELETE FROM grades WHERE tenant_id = ? AND course_id = ? AND user_id = ? AND assignment_id = ?', user.tenantId, row.course_id, row.user_id, row.assignment_id);
    await run(`INSERT INTO grades(id, tenant_id, course_id, user_id, assignment_id, score, comment, graded_by, published_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, newId(), user.tenantId, row.course_id, row.user_id, row.assignment_id,
      finalScore, String(feedback || ''), user.id, shouldPublish ? reviewedAt : null, reviewedAt);
    await addLearningEvent(user, row.course_id, 'review', '', { submissionId, assignmentId: row.assignment_id, score: finalScore }, row.user_id);
    if (shouldPublish) {
      await notify({
        tenantId: user.tenantId, userId: row.user_id,
        title: '作业成绩已发布', detail: `《${row.title}》成绩已发布：${finalScore} 分。`,
        eventType: 'submission.grade_published', courseId: row.course_id,
        entityType: 'submission', entityId: submissionId,
        href: `#/s-practice?course=${encodeURIComponent(row.course_id)}&assignment=${encodeURIComponent(row.assignment_id)}`,
        dedupeKey: `submission:${submissionId}:grade_published:v${row.revision}`,
      });
    }
  });
  await audit(user, 'finalize_submission', 'submissions', submissionId, { score: finalScore, publish: shouldPublish });
  return await get('SELECT * FROM submissions WHERE id = ? AND tenant_id = ?', submissionId, user.tenantId);
}
