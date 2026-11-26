import { HttpError } from '../auth.mjs';
import { all, get } from '../db.mjs';

export function assertRole(user, roles) {
  if (!user || !roles.includes(user.accountType)) {
    throw new HttpError(403, '当前账号没有执行该操作的权限', 'FORBIDDEN');
  }
}

export async function teacherCourseIds(user) {
  if (!['teacher', 'admin'].includes(user?.accountType)) return [];
  const rows = user.accountType === 'admin'
    ? await all('SELECT id FROM courses WHERE tenant_id = ?', user.tenantId)
    : await all(
      `SELECT c.id FROM courses c
        WHERE c.tenant_id = ? AND (c.owner_id = ? OR EXISTS (
          SELECT 1 FROM course_members cm WHERE cm.course_id = c.id AND cm.tenant_id = c.tenant_id
            AND cm.user_id = ? AND cm.role IN ('teacher','ta')
        ))`,
      user.tenantId, user.id, user.id);
  return rows.map((row) => row.id);
}

export async function studentCourseIds(user) {
  if (user?.accountType !== 'student') return [];
  const rows = await all(`SELECT c.id FROM courses c JOIN course_members cm ON cm.course_id = c.id AND cm.tenant_id = c.tenant_id
    WHERE c.tenant_id = ? AND cm.user_id = ? AND cm.role = 'student'`, user.tenantId, user.id);
  return rows.map((row) => row.id);
}

export async function accessibleCourseIds(user) {
  const [teachers, students] = await Promise.all([teacherCourseIds(user), studentCourseIds(user)]);
  return [...new Set([...teachers, ...students])];
}

export async function canAccessCourse(user, courseId) {
  if (!user || !courseId) return false;
  if (user.accountType === 'admin') return Boolean(await get('SELECT id FROM courses WHERE id = ? AND tenant_id = ?', courseId, user.tenantId));
  const roles = user.accountType === 'teacher' ? ['teacher', 'ta'] : user.accountType === 'student' ? ['student'] : [];
  if (!roles.length) return false;
  return Boolean(await get(`SELECT c.id FROM courses c WHERE c.id = ? AND c.tenant_id = ? AND (
    (?::boolean AND c.owner_id = ?) OR EXISTS (SELECT 1 FROM course_members cm
      WHERE cm.tenant_id = c.tenant_id AND cm.course_id = c.id AND cm.user_id = ? AND cm.role = ANY(?::text[]))
  )`, courseId, user.tenantId, user.accountType === 'teacher', user.id, user.id, roles));
}

export async function assertCourseAccess(user, courseId) {
  if (!await canAccessCourse(user, courseId)) throw new HttpError(403, '无权访问该课程', 'FORBIDDEN');
}

export async function ownsRow(user, table, id) {
  const allowed = ['courses', 'materials', 'reminders', 'question_bank', 'papers'];
  if (!allowed.includes(table)) return false;
  const row = await get(`SELECT owner_id FROM ${table} WHERE id = ?`, id);
  return Boolean(row && row.owner_id === user.id);
}

export async function canManageQuestion(user, questionId) {
  const row = await get('SELECT course_id, author_id FROM questions WHERE id = ? AND tenant_id = ?', questionId, user.tenantId);
  if (!row) return false;
  return row.author_id === user.id || (await teacherCourseIds(user)).includes(row.course_id);
}
