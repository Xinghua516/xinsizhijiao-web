import { all, get } from '../db.mjs';
import { assertTeacherCourse, courseSession, isoTime, sessionRoster } from './learning-common.mjs';

const placeholders = (ids) => ids.map(() => '?').join(',');

function effectiveRemedialStatus(row) {
  if (!row) return 'none';
  if (['completed', 'cancelled'].includes(row.status)) return row.status;
  if (row.due_at && new Date(row.due_at).getTime() < Date.now()) return 'overdue';
  return row.status;
}

function classTaskStatus(assignments, submissions) {
  if (!assignments.length) return 'not_assigned';
  const states = assignments.map((assignment) => {
    const submission = submissions.get(assignment.id);
    if (submission) {
      if (submission.status === 'needs_revision') return 'needs_revision';
      if (submission.status === 'reviewed') return 'reviewed';
      return 'submitted';
    }
    if (assignment.due_at && new Date(assignment.due_at).getTime() < Date.now()) return 'overdue';
    return 'pending';
  });
  for (const state of ['needs_revision', 'overdue', 'submitted', 'pending']) {
    if (states.includes(state)) return state;
  }
  return 'reviewed';
}

export async function sessionLearningStatus(user, courseId, sessionId) {
  await assertTeacherCourse(user, courseId);
  const session = await courseSession(user, courseId, sessionId);
  const roster = await sessionRoster(session);
  const userIds = roster.map((row) => row.user_id);
  if (!userIds.length) {
    return {
      courseId, courseSessionId: session.id, startsAt: isoTime(session.starts_at),
      classId: session.class_id, groupId: session.group_id, generatedAt: new Date().toISOString(),
      metricDefinitions: {
        preclass: '当前课前任务是否存在、学生是否提交；截止后未提交记为 overdue',
        attendance: '本课次已保存的学生级考勤状态；未保存记为 unknown',
        classTask: '本课次关联实践任务的提交/复核状态；未安排任务记为 not_assigned',
        remedial: '本课次补学任务状态；超过截止且未完成/取消时读取口径记为 overdue',
      },
      items: [],
    };
  }

  const task = await get('SELECT * FROM preclass_tasks WHERE tenant_id = ? AND course_session_id = ? AND is_current = true', user.tenantId, session.id);
  const [users, responses, attendance, assignments, submissionRows, remedialRows] = await Promise.all([
    all('SELECT id, name FROM users WHERE tenant_id = ? AND id = ANY(?::text[])', user.tenantId, userIds),
    task ? all('SELECT student_user_id, updated_at FROM preclass_responses WHERE tenant_id = ? AND task_id = ? AND student_user_id = ANY(?::text[])',
      user.tenantId, task.id, userIds) : [],
    all(`SELECT DISTINCT ON (user_id) user_id, status, updated_at FROM attendance_records
      WHERE tenant_id = ? AND course_session_id = ? AND user_id = ANY(?::text[])
      ORDER BY user_id, updated_at DESC, id DESC`, user.tenantId, session.id, userIds),
    all(`SELECT id, title, due_at, status FROM assignments
      WHERE tenant_id = ? AND course_id = ? AND course_session_id = ? ORDER BY created_at, id`, user.tenantId, courseId, session.id),
    all(`SELECT s.assignment_id, s.user_id, s.status, s.updated_at FROM submissions s
      JOIN assignments a ON a.id = s.assignment_id AND a.tenant_id = s.tenant_id
      WHERE a.tenant_id = ? AND a.course_id = ? AND a.course_session_id = ? AND s.user_id = ANY(?::text[])`,
    user.tenantId, courseId, session.id, userIds),
    all(`SELECT DISTINCT ON (student_user_id) student_user_id, status, due_at, updated_at FROM remedial_tasks
      WHERE tenant_id = ? AND course_session_id = ? AND student_user_id = ANY(?::text[])
      ORDER BY student_user_id, updated_at DESC, id DESC`, user.tenantId, session.id, userIds),
  ]);

  const userMap = new Map(users.map((row) => [row.id, row.name]));
  const responseMap = new Map(responses.map((row) => [row.student_user_id, row]));
  const attendanceMap = new Map(attendance.map((row) => [row.user_id, row]));
  const submissionMap = new Map(submissionRows.map((row) => [`${row.assignment_id}:${row.user_id}`, row]));
  const remedialMap = new Map(remedialRows.map((row) => [row.student_user_id, row]));

  return {
    courseId,
    courseSessionId: session.id,
    startsAt: isoTime(session.starts_at),
    classId: session.class_id,
    groupId: session.group_id,
    generatedAt: new Date().toISOString(),
    metricDefinitions: {
      preclass: '当前课前任务是否存在、学生是否提交；截止后未提交记为 overdue',
      attendance: '本课次已保存的学生级考勤状态；未保存记为 unknown',
      classTask: '本课次关联实践任务的提交/复核状态；未安排任务记为 not_assigned',
      remedial: '本课次补学任务状态；超过截止且未完成/取消时读取口径记为 overdue',
    },
    items: roster.map((row) => {
      const response = responseMap.get(row.user_id);
      const attendanceRow = attendanceMap.get(row.user_id);
      const remedial = remedialMap.get(row.user_id);
      const preclassStatus = !task ? 'not_configured'
        : response ? 'submitted'
          : task.due_at && new Date(task.due_at).getTime() < Date.now() ? 'overdue'
            : task.status === 'closed' ? 'closed' : 'pending';
      const taskSubmissions = new Map();
      for (const assignment of assignments) {
        const submission = submissionMap.get(`${assignment.id}:${row.user_id}`);
        if (submission) taskSubmissions.set(assignment.id, submission);
      }
      return {
        studentId: row.user_id,
        studentName: userMap.get(row.user_id) || '',
        studentNo: row.student_no,
        classId: row.class_id,
        preclassStatus,
        attendanceStatus: attendanceRow?.status || 'unknown',
        classTaskStatus: classTaskStatus(assignments, taskSubmissions),
        remedialStatus: effectiveRemedialStatus(remedial),
        remedialPersistedStatus: remedial?.status || null,
        updatedAt: isoTime(response?.updated_at || attendanceRow?.updated_at || remedial?.updated_at || null),
      };
    }),
  };
}
