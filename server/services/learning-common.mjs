import { all, get, newId, now, run } from '../db.mjs';
import { HttpError } from '../auth.mjs';
import { assertCourseAccess, assertRole, teacherCourseIds } from './authorization.mjs';

export { assertCourseAccess, assertRole };

export async function assertTeacherCourse(user, courseId) {
  assertRole(user, ['teacher', 'admin']);
  if (!(await teacherCourseIds(user)).includes(courseId)) throw new HttpError(403, '无权管理该课程', 'FORBIDDEN');
}

export async function auditBusiness(user, action, entity, entityId, detail = {}) {
  await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)`, newId(), user.tenantId, user.id, action, entity, entityId, JSON.stringify(detail));
}

export async function courseSession(user, courseId, sessionId) {
  const session = await get(`SELECT s.*, t.timezone FROM course_sessions s
    JOIN tenants t ON t.id = s.tenant_id
    WHERE s.id = ? AND s.tenant_id = ? AND s.course_id = ?`, sessionId, user.tenantId, courseId);
  if (!session) throw new HttpError(404, '课程课次不存在', 'SESSION_NOT_FOUND');
  await assertCourseAccess(user, courseId);
  return session;
}

export async function assertStudentOnSession(user, session) {
  if (user.accountType !== 'student' || user.tenantId !== session.tenant_id) throw new HttpError(403, '无权访问该学生课次', 'FORBIDDEN');
  const member = await get(`SELECT u.id FROM users u
    WHERE u.id = ? AND u.tenant_id = ? AND u.status = 'active' AND u.account_type = 'student' AND EXISTS (
      SELECT 1 FROM class_members cm JOIN classes cl ON cl.id = cm.class_id
      WHERE cm.user_id = u.id AND cl.tenant_id = u.tenant_id AND cl.course_id = ? AND (
        (?::text IS NOT NULL AND cl.id = ?) OR
        (?::text IS NOT NULL AND EXISTS (SELECT 1 FROM teaching_group_classes tgc WHERE tgc.group_id = ? AND tgc.class_id = cl.id)) OR
        (?::text IS NULL AND ?::text IS NULL)
      )
    )`, user.id, session.tenant_id, session.course_id,
    session.class_id, session.class_id, session.group_id, session.group_id, session.class_id, session.group_id);
  if (!member) throw new HttpError(403, '不是本课次的学生', 'FORBIDDEN');
  return true;
}

export async function sessionRoster(session) {
  if (session.class_id) {
    return await all(`SELECT DISTINCT u.id AS user_id, cm.student_no, cl.id AS class_id
      FROM class_members cm JOIN classes cl ON cl.id = cm.class_id
      JOIN users u ON u.id = cm.user_id AND u.tenant_id = cl.tenant_id
      WHERE cl.tenant_id = ? AND cl.course_id = ? AND cl.id = ? AND u.status = 'active' AND u.account_type = 'student'
      ORDER BY cm.student_no, u.id`, session.tenant_id, session.course_id, session.class_id);
  }
  if (session.group_id) {
    return await all(`SELECT * FROM (SELECT DISTINCT ON (u.id) u.id AS user_id, cm.student_no, cl.id AS class_id
      FROM teaching_group_classes tgc JOIN classes cl ON cl.id = tgc.class_id
      JOIN class_members cm ON cm.class_id = cl.id JOIN users u ON u.id = cm.user_id AND u.tenant_id = cl.tenant_id
      WHERE tgc.group_id = ? AND cl.tenant_id = ? AND cl.course_id = ? AND u.status = 'active' AND u.account_type = 'student'
      ORDER BY u.id, cm.student_no, cl.id) roster ORDER BY student_no, user_id`, session.group_id, session.tenant_id, session.course_id);
  }
  const classRoster = await all(`SELECT DISTINCT ON (u.id) u.id AS user_id, cm.student_no, cl.id AS class_id
    FROM classes cl JOIN class_members cm ON cm.class_id = cl.id
    JOIN users u ON u.id = cm.user_id AND u.tenant_id = cl.tenant_id
    WHERE cl.tenant_id = ? AND cl.course_id = ? AND u.status = 'active' AND u.account_type = 'student'
    ORDER BY u.id, cm.student_no, cl.id`, session.tenant_id, session.course_id);
  if (classRoster.length) return classRoster;
  return await all(`SELECT u.id AS user_id, '' AS student_no, NULL::text AS class_id
    FROM course_members cm JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id
    WHERE cm.tenant_id = ? AND cm.course_id = ? AND cm.role = 'student' AND u.status = 'active' AND u.account_type = 'student' ORDER BY u.id`, session.tenant_id, session.course_id);
}

export function localDateTime(value, timeZone = 'Asia/Shanghai') {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, '时间格式无效', 'INVALID_DATETIME');
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).format(date);
  } catch {
    throw new HttpError(500, '租户时区配置无效', 'INVALID_TENANT_TIMEZONE');
  }
}

export function isoDateInZone(value, timeZone = 'Asia/Shanghai') {
  return localDateTime(value, timeZone).slice(0, 10);
}

export function parseDateTime(value, label = '时间') {
  const date = new Date(value);
  if (typeof value !== 'string' || !value || Number.isNaN(date.getTime())) throw new HttpError(400, `${label}格式无效`, 'INVALID_DATETIME');
  return date.toISOString();
}

export function cleanText(value, maxLength, label = '内容', { required = false } = {}) {
  const text = String(value ?? '').replace(/\u0000/g, '').trim();
  if (required && !text) throw new HttpError(400, `${label}不能为空`, 'VALIDATION_ERROR');
  if (text.length > maxLength) throw new HttpError(422, `${label}不能超过 ${maxLength} 个字符`, 'VALIDATION_ERROR');
  return text;
}

export function positiveInteger(value, label, { max = Number.MAX_SAFE_INTEGER, optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === '')) return null;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > max) throw new HttpError(400, `${label}必须是 1 到 ${max} 之间的整数`, 'VALIDATION_ERROR');
  return number;
}

export function boundedPage(url, { limit = 50, maximum = 200 } = {}) {
  const raw = url.searchParams.get('limit');
  if (!raw) return { limit };
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > maximum) throw new HttpError(400, `limit 必须为 1 到 ${maximum}`, 'INVALID_LIMIT');
  return { limit: value };
}

export function isoTime(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function isUniqueViolation(error) {
  return error?.code === '23505';
}

export { get, all, run, newId, now };
