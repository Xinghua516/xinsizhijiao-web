import { randomInt } from 'node:crypto';
import qrcode from 'qrcode-generator';
import { consumeAuthRateLimits, HttpError, publicUser } from '../auth.mjs';
import { all, get, newId, now, run, transaction } from '../db.mjs';
import { assertRole, teacherCourseIds } from './authorization.mjs';
import { assertStudentOnSession, courseSession, isoDateInZone, isoTime } from './learning-common.mjs';
import { listSessionAttendance, saveSessionAttendance } from './crud.mjs';
import { notify } from './notifications.mjs';

const unfinishedRemedialStatuses = ['pending', 'in_progress', 'overdue', 'submitted'];
const unfinishedRemedialStatusSql = unfinishedRemedialStatuses.map(() => '?').join(',');

function cleanCode(value) {
  const code = String(value || '').trim();
  if (!/^[0-9]{6}$/.test(code)) throw new HttpError(400, '签到码必须为 6 位数字', 'INVALID_CHECKIN_CODE');
  return code;
}

function checkinDto(row, { includeCode = false } = {}) {
  if (!row) return null;
  return {
    id: row.id,
    courseId: row.course_id,
    courseName: row.course_name || '',
    classId: row.class_id,
    className: row.class_name || '',
    courseSessionId: row.course_session_id,
    status: row.status,
    startsAt: isoTime(row.starts_at),
    expiresAt: isoTime(row.expires_at),
    closedAt: isoTime(row.closed_at),
    durationSeconds: row.duration_seconds,
    signedCount: Number(row.signed_count || 0),
    rosterCount: Number(row.roster_count || 0),
    myStatus: row.my_status || null,
    mySignedAt: isoTime(row.my_signed_at),
    ...(includeCode ? { code: row.code } : {}),
  };
}

async function managedScope(user, payload) {
  assertRole(user, ['teacher', 'admin']);
  const courseId = String(payload.courseId || '').trim();
  const classId = String(payload.classId || '').trim();
  const sessionId = String(payload.courseSessionId || '').trim();
  if (!courseId || !classId || !sessionId) throw new HttpError(400, '课程、班级和课次不能为空', 'ATTENDANCE_SCOPE_REQUIRED');
  if (!(await teacherCourseIds(user)).includes(courseId)) throw new HttpError(403, '无权管理该课程', 'FORBIDDEN');
  const session = await courseSession(user, courseId, sessionId);
  const scope = await get(`SELECT cl.id, cl.name AS class_name, c.name AS course_name
    FROM classes cl JOIN courses c ON c.id = cl.course_id AND c.tenant_id = cl.tenant_id
    JOIN course_sessions cs ON cs.id = ? AND cs.tenant_id = cl.tenant_id AND cs.course_id = cl.course_id
    WHERE cl.tenant_id = ? AND cl.id = ? AND cl.course_id = ? AND (
      cl.id = cs.class_id OR (cs.class_id IS NULL AND (cs.group_id IS NULL OR EXISTS (
        SELECT 1 FROM teaching_group_classes tgc WHERE tgc.group_id = cs.group_id AND tgc.class_id = cl.id
      )))
    )`, sessionId, user.tenantId, classId, courseId);
  if (!scope) throw new HttpError(422, '班级不属于该课次', 'SESSION_CLASS_MISMATCH');
  return { session, classId, courseId, sessionId, className: scope.class_name, courseName: scope.course_name };
}

async function rosterUsers(tenantId, classId) {
  return await all(`SELECT u.id, u.name FROM class_members cm
    JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id
    WHERE cm.tenant_id = ? AND cm.class_id = ? AND u.status = 'active' AND u.account_type = 'student'
    ORDER BY cm.student_no, u.id`, tenantId, classId);
}

async function teacherRecipients(tenantId, courseId) {
  return await all(`SELECT DISTINCT u.id FROM users u
    WHERE u.tenant_id = ? AND u.account_type = 'teacher' AND u.status = 'active' AND (
      EXISTS (SELECT 1 FROM courses c WHERE c.id = ? AND c.tenant_id = u.tenant_id AND c.owner_id = u.id)
      OR EXISTS (SELECT 1 FROM course_members cm WHERE cm.course_id = ? AND cm.tenant_id = u.tenant_id
        AND cm.user_id = u.id AND cm.role IN ('teacher','ta'))
    ) ORDER BY u.id`, tenantId, courseId, courseId);
}

async function activeCode(tenantId) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    const existing = await get(`SELECT id FROM attendance_checkins
      WHERE tenant_id = ? AND code = ? AND status = 'open'`, tenantId, code);
    if (!existing) return code;
  }
  throw new HttpError(503, '签到码暂时无法生成，请重试', 'CHECKIN_CODE_UNAVAILABLE');
}

export async function startAttendanceCheckin(user, payload = {}) {
  const scope = await managedScope(user, payload);
  const duration = payload.durationSeconds === undefined ? 120 : Number(payload.durationSeconds);
  if (!Number.isInteger(duration) || duration < 30 || duration > 900) {
    throw new HttpError(422, '签到时长必须为 30 到 900 秒', 'INVALID_CHECKIN_DURATION');
  }
  const current = Date.now();
  const startsAt = Date.parse(scope.session.starts_at);
  const endsAt = Date.parse(scope.session.ends_at);
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || current < startsAt || current >= endsAt) {
    throw new HttpError(409, '只能在课次进行期间发起签到', 'CHECKIN_OUTSIDE_SESSION');
  }
  const expiresAt = Math.min(current + duration * 1000, endsAt);
  if (expiresAt - current < 30 * 1000) throw new HttpError(409, '本节课剩余时间不足 30 秒', 'CHECKIN_SESSION_TOO_SHORT');
  const existing = await get(`SELECT * FROM attendance_checkins
    WHERE tenant_id = ? AND course_id = ? AND course_session_id = ? AND class_id = ? AND status = 'open'`,
  user.tenantId, scope.courseId, scope.sessionId, scope.classId);
  if (existing) {
    if (Date.parse(existing.expires_at) <= current) await closeAttendanceCheckin(user, existing.id, { status: 'expired' });
    else throw new HttpError(409, '当前课次已有进行中的签到', 'CHECKIN_ALREADY_ACTIVE');
  }
  const id = newId();
  const code = await activeCode(user.tenantId);
  const timestamp = now();
  const row = await transaction(async () => {
    await run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', JSON.stringify(['attendance-checkin', user.tenantId, scope.sessionId, scope.classId]));
    const conflict = await get(`SELECT id FROM attendance_checkins
      WHERE tenant_id = ? AND course_id = ? AND course_session_id = ? AND class_id = ? AND status = 'open'`,
    user.tenantId, scope.courseId, scope.sessionId, scope.classId);
    if (conflict) throw new HttpError(409, '当前课次已有进行中的签到', 'CHECKIN_ALREADY_ACTIVE');
    await run(`INSERT INTO attendance_checkins(id, tenant_id, course_id, class_id, course_session_id, code,
      status, duration_seconds, starts_at, expires_at, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?)`, id, user.tenantId, scope.courseId, scope.classId,
    scope.sessionId, code, duration, new Date(current).toISOString(), new Date(expiresAt).toISOString(), user.id, timestamp, timestamp);
    return await get('SELECT * FROM attendance_checkins WHERE id = ? AND tenant_id = ?', id, user.tenantId);
  });
  const roster = await rosterUsers(user.tenantId, scope.classId);
  for (const student of roster) {
    await notify({
      tenantId: user.tenantId, userId: student.id,
      title: '教师发起了课堂签到', detail: '请扫描教师屏幕上的二维码，或输入 6 位签到码。',
      eventType: 'attendance.checkin_started', courseId: scope.courseId,
      entityType: 'attendance_checkin', entityId: id,
      href: `#/s-home?course=${encodeURIComponent(scope.courseId)}&session=${encodeURIComponent(scope.sessionId)}`, dedupeKey: `attendance-checkin:${id}:started:${student.id}`,
    });
  }
  return { ...checkinDto(row, { includeCode: true }), courseName: scope.courseName, className: scope.className, rosterCount: roster.length };
}

export async function teacherAttendanceCheckinView(user, payload = {}) {
  const scope = await managedScope(user, payload);
  const active = await get(`SELECT * FROM attendance_checkins
    WHERE tenant_id = ? AND course_id = ? AND course_session_id = ? AND class_id = ? AND status = 'open'
    ORDER BY starts_at DESC LIMIT 1`, user.tenantId, scope.courseId, scope.sessionId, scope.classId);
  if (active && Date.parse(active.expires_at) <= Date.now()) await closeAttendanceCheckin(user, active.id, { status: 'expired' });
  const current = await get(`SELECT * FROM attendance_checkins
    WHERE tenant_id = ? AND course_id = ? AND course_session_id = ? AND class_id = ? AND status = 'open'
    ORDER BY starts_at DESC LIMIT 1`, user.tenantId, scope.courseId, scope.sessionId, scope.classId);
  const latest = await get(`SELECT * FROM attendance_checkins
    WHERE tenant_id = ? AND course_id = ? AND course_session_id = ? AND class_id = ?
    ORDER BY starts_at DESC LIMIT 1`, user.tenantId, scope.courseId, scope.sessionId, scope.classId);
  const attendance = await listSessionAttendance(user, scope.courseId, scope.sessionId, scope.classId);
  const signed = current ? await get(`SELECT COUNT(*)::int AS count FROM attendance_records
    WHERE tenant_id = ? AND attendance_checkin_id = ?`, user.tenantId, current.id) : null;
  const latestSigned = latest ? await get(`SELECT COUNT(*)::int AS count FROM attendance_records
    WHERE tenant_id = ? AND attendance_checkin_id = ?`, user.tenantId, latest.id) : null;
  return {
    active: current ? { ...checkinDto(current, { includeCode: true }), courseName: scope.courseName, className: scope.className,
      rosterCount: attendance.records.length, signedCount: signed?.count || 0 } : null,
    latest: latest ? { ...checkinDto(latest), courseName: scope.courseName, className: scope.className,
      rosterCount: attendance.records.length, signedCount: latestSigned?.count || 0 } : null,
    records: attendance.records,
  };
}

export async function attendanceCheckinQr(user, checkinId, baseUrl) {
  assertRole(user, ['teacher', 'admin']);
  const row = await get(`SELECT ci.*, c.name AS course_name, cl.name AS class_name
    FROM attendance_checkins ci
    JOIN courses c ON c.id = ci.course_id AND c.tenant_id = ci.tenant_id
    JOIN classes cl ON cl.id = ci.class_id AND cl.tenant_id = ci.tenant_id
    WHERE ci.id = ? AND ci.tenant_id = ?`, checkinId, user.tenantId);
  if (!row) throw new HttpError(404, '签到不存在', 'CHECKIN_NOT_FOUND');
  if (!(await teacherCourseIds(user)).includes(row.course_id)) throw new HttpError(403, '无权查看该课程签到', 'FORBIDDEN');
  if (row.status !== 'open') throw new HttpError(410, '签到已结束', 'CHECKIN_CLOSED');
  if (Date.parse(row.expires_at) <= Date.now()) throw new HttpError(410, '签到已过期', 'CHECKIN_EXPIRED');
  const base = String(baseUrl || '').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) throw new HttpError(500, '无法生成可访问的签到地址', 'CHECKIN_QR_BASE_URL_INVALID');
  const url = `${base}/#/s-home?checkin=${encodeURIComponent(row.code)}`;
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  return {
    svg: qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true }),
    url,
    code: row.code,
    expiresAt: isoTime(row.expires_at),
    courseName: row.course_name,
    className: row.class_name,
  };
}

export async function studentActiveAttendanceCheckins(user) {
  if (user.accountType !== 'student') return [];
  return (await all(`SELECT DISTINCT ci.*, c.name AS course_name, cl.name AS class_name,
      (SELECT COUNT(*)::int FROM attendance_records ar WHERE ar.tenant_id = ci.tenant_id AND ar.attendance_checkin_id = ci.id) AS signed_count,
      (SELECT COUNT(*)::int FROM class_members cm JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id
        WHERE cm.tenant_id = ci.tenant_id AND cm.class_id = ci.class_id AND u.status = 'active' AND u.account_type = 'student') AS roster_count,
      (SELECT ar.status FROM attendance_records ar WHERE ar.tenant_id = ci.tenant_id
        AND ar.attendance_checkin_id = ci.id AND ar.user_id = ?) AS my_status,
      (SELECT ar.checked_at FROM attendance_records ar WHERE ar.tenant_id = ci.tenant_id
        AND ar.attendance_checkin_id = ci.id AND ar.user_id = ?) AS my_signed_at
    FROM attendance_checkins ci
    JOIN classes cl ON cl.id = ci.class_id AND cl.tenant_id = ci.tenant_id
    JOIN courses c ON c.id = ci.course_id AND c.tenant_id = ci.tenant_id
    JOIN course_sessions cs ON cs.id = ci.course_session_id AND cs.tenant_id = ci.tenant_id AND cs.course_id = ci.course_id
    JOIN class_members cm ON cm.class_id = ci.class_id AND cm.user_id = ? AND cm.tenant_id = ci.tenant_id
    WHERE ci.tenant_id = ? AND ci.status = 'open' AND ci.expires_at > now() AND (
      cl.id = cs.class_id OR (cs.class_id IS NULL AND (cs.group_id IS NULL OR EXISTS (
        SELECT 1 FROM teaching_group_classes tgc WHERE tgc.group_id = cs.group_id AND tgc.class_id = cl.id
      )))
    ) ORDER BY ci.starts_at DESC, ci.id`, user.id, user.id, user.id, user.tenantId)).map((row) => checkinDto(row));
}

export async function submitAttendanceCheckin(user, code) {
  if (user.accountType !== 'student') throw new HttpError(403, '只有学生可以签到', 'FORBIDDEN');
  await consumeAuthRateLimits(user.tenantId, [['attendance_checkin', user.id, 20, 60000]]);
  const normalizedCode = cleanCode(code);
  const checkin = await get(`SELECT * FROM attendance_checkins
    WHERE tenant_id = ? AND code = ? AND status = 'open'`, user.tenantId, normalizedCode);
  if (!checkin) throw new HttpError(404, '签到码无效或签到已结束', 'CHECKIN_NOT_ACTIVE');
  if (Date.parse(checkin.expires_at) <= Date.now()) throw new HttpError(410, '签到已过期', 'CHECKIN_EXPIRED');
  const membership = await get(`SELECT 1 FROM class_members
    WHERE tenant_id = ? AND class_id = ? AND user_id = ? AND course_id = ?`,
  user.tenantId, checkin.class_id, user.id, checkin.course_id);
  if (!membership) throw new HttpError(404, '签到码无效或签到已结束', 'CHECKIN_NOT_ACTIVE');
  const session = await courseSession(user, checkin.course_id, checkin.course_session_id);
  await assertStudentOnSession(user, session);
  const timestamp = now();
  const result = await transaction(async () => {
    const locked = await get(`SELECT * FROM attendance_checkins
      WHERE tenant_id = ? AND id = ? AND status = 'open' FOR UPDATE`, user.tenantId, checkin.id);
    if (!locked || Date.parse(locked.expires_at) <= Date.now()) throw new HttpError(410, '签到已过期', 'CHECKIN_EXPIRED');
    await run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', JSON.stringify(['attendance', user.tenantId, locked.course_session_id]));
    const classRow = await get(`SELECT cl.name AS class_name, c.name AS course_name,
      (SELECT COUNT(*)::int FROM class_members cm JOIN users u ON u.id = cm.user_id AND u.tenant_id = cm.tenant_id
        WHERE cm.tenant_id = ? AND cm.class_id = ? AND u.status = 'active' AND u.account_type = 'student') AS expected
      FROM classes cl JOIN courses c ON c.id = cl.course_id AND c.tenant_id = cl.tenant_id
      WHERE cl.tenant_id = ? AND cl.id = ?`, user.tenantId, locked.class_id, user.tenantId, locked.class_id);
    let attendance = await get(`SELECT * FROM attendance
      WHERE tenant_id = ? AND course_id = ? AND class_id = ? AND course_session_id = ? FOR UPDATE`,
    user.tenantId, locked.course_id, locked.class_id, locked.course_session_id);
    if (!attendance) {
      const attendanceId = newId();
      await run(`INSERT INTO attendance(id, tenant_id, course_id, class_id, course_session_id, date, class_name,
        course_name, expected, present, absent_ids, remark, source_session_key)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?)`, attendanceId, user.tenantId, locked.course_id, locked.class_id,
      locked.course_session_id, isoDateInZone(session.starts_at, session.timezone || 'Asia/Shanghai'), classRow.class_name,
      classRow.course_name, classRow.expected, '课堂签到', locked.course_session_id);
      attendance = await get('SELECT * FROM attendance WHERE id = ? AND tenant_id = ?', attendanceId, user.tenantId);
    }
    const previous = await get(`SELECT * FROM attendance_records
      WHERE tenant_id = ? AND attendance_id = ? AND user_id = ? FOR UPDATE`, user.tenantId, attendance.id, user.id);
    if (previous?.attendance_checkin_id === locked.id && previous.status === 'present') {
      return { checkinId: locked.id, attendanceRecordId: previous.id, status: 'present', signedAt: isoTime(previous.checked_at || previous.updated_at), idempotent: true };
    }
    const record = await run(`INSERT INTO attendance_records(id, tenant_id, attendance_id, course_id, class_id,
      course_session_id, attendance_checkin_id, user_id, status, remark, recorded_by, checked_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'present', '课堂签到', ?, ?, ?, ?)
      ON CONFLICT(attendance_id, user_id) DO UPDATE SET status = 'present', remark = '课堂签到',
        recorded_by = excluded.recorded_by, attendance_checkin_id = excluded.attendance_checkin_id,
        checked_at = excluded.checked_at, updated_at = excluded.updated_at
      RETURNING id, checked_at`, newId(), user.tenantId, attendance.id, locked.course_id, locked.class_id,
    locked.course_session_id, locked.id, user.id, user.id, timestamp, previous?.created_at || timestamp, timestamp);
    await run(`UPDATE attendance a SET
      expected = ?,
      present = (SELECT COUNT(*)::int FROM attendance_records ar WHERE ar.attendance_id = a.id AND ar.status IN ('present','late')),
      absent_ids = COALESCE((SELECT string_agg(ar.user_id, '、' ORDER BY ar.user_id) FROM attendance_records ar
        WHERE ar.attendance_id = a.id AND ar.status = 'absent'), '')
      WHERE id = ? AND tenant_id = ?`, classRow.expected, attendance.id, user.tenantId);
    const cancelled = await all(`UPDATE remedial_tasks SET status = 'cancelled', completed_at = NULL, updated_at = ?
      WHERE tenant_id = ? AND course_id = ? AND course_session_id = ? AND student_user_id = ?
        AND status IN (${unfinishedRemedialStatusSql}) RETURNING id, updated_at`,
    timestamp, user.tenantId, locked.course_id, locked.course_session_id, user.id, ...unfinishedRemedialStatuses);
    await run(`INSERT INTO learning_events(id, tenant_id, course_id, user_id, type, chapter, payload_json, created_at)
      VALUES (?, ?, ?, ?, 'attendance', '', ?, ?)`, newId(), user.tenantId, locked.course_id, user.id,
    JSON.stringify({ attendanceId: attendance.id, attendanceCheckinId: locked.id, classId: locked.class_id, status: 'present' }), timestamp);
    for (const task of cancelled) {
      await notify({
        tenantId: user.tenantId, userId: user.id,
        title: '补学任务已取消', detail: '你已完成课堂签到，出勤已更正。',
        eventType: 'remedial.cancelled', courseId: locked.course_id,
        entityType: 'remedial_task', entityId: task.id, href: `#/s-learning?course=${encodeURIComponent(locked.course_id)}&session=${encodeURIComponent(locked.course_session_id)}&task=${encodeURIComponent(task.id)}&tab=remedial`,
        dedupeKey: `remedial:${task.id}:cancelled:v${isoTime(task.updated_at)}`,
      });
    }
    await notify({
      tenantId: user.tenantId, userId: user.id,
      title: '课堂签到成功', detail: '出勤状态已记录为出勤。',
      eventType: 'attendance.checkin_succeeded', courseId: locked.course_id,
      entityType: 'attendance_checkin', entityId: locked.id, href: `#/s-home?course=${encodeURIComponent(locked.course_id)}&session=${encodeURIComponent(locked.course_session_id)}`,
      dedupeKey: `attendance-checkin:${locked.id}:student:${user.id}:succeeded`,
    });
    for (const teacher of await teacherRecipients(user.tenantId, locked.course_id)) {
      await notify({
        tenantId: user.tenantId, userId: teacher.id,
        title: '有学生完成课堂签到', detail: `${classRow.class_name}签到名单已更新。`,
        eventType: 'attendance.checkin_received', courseId: locked.course_id,
        entityType: 'attendance_checkin', entityId: locked.id, href: `#/t-attend?course=${encodeURIComponent(locked.course_id)}&session=${encodeURIComponent(locked.course_session_id)}`,
        dedupeKey: `attendance-checkin:${locked.id}:teacher:${teacher.id}:${user.id}`,
      });
    }
    const savedRecord = record.rows[0];
    return { checkinId: locked.id, attendanceRecordId: savedRecord.id, status: 'present', signedAt: isoTime(savedRecord.checked_at), idempotent: false };
  });
  await auditCheckin(user, 'student_sign', checkin.id, { courseId: checkin.course_id, classId: checkin.class_id, attendanceRecordId: result.attendanceRecordId });
  return result;
}

export async function closeAttendanceCheckin(user, checkinId, { status = 'closed' } = {}) {
  assertRole(user, ['teacher', 'admin']);
  if (!['closed', 'expired'].includes(status)) throw new HttpError(422, '签到关闭状态无效', 'INVALID_CHECKIN_STATUS');
  const checkin = await get(`SELECT * FROM attendance_checkins WHERE tenant_id = ? AND id = ?`, user.tenantId, checkinId);
  if (!checkin) throw new HttpError(404, '签到不存在', 'CHECKIN_NOT_FOUND');
  if (!(await teacherCourseIds(user)).includes(checkin.course_id)) throw new HttpError(403, '无权管理该签到', 'FORBIDDEN');
  if (checkin.status !== 'open') return { ...checkinDto(checkin), alreadyFinalized: true };
  const result = await transaction(async () => {
    const locked = await get(`SELECT * FROM attendance_checkins
      WHERE tenant_id = ? AND id = ? AND status = 'open' FOR UPDATE`, user.tenantId, checkinId);
    if (!locked) return { alreadyFinalized: true };
    const timestamp = now();
    await run(`UPDATE attendance_checkins SET status = ?, closed_at = ?, updated_at = ?
      WHERE tenant_id = ? AND id = ? AND status = 'open'`, status, timestamp, timestamp, user.tenantId, checkinId);
    const attendance = await listSessionAttendance(user, locked.course_id, locked.course_session_id, locked.class_id);
    const records = attendance.records.map((row) => ({
      studentId: row.studentId,
      status: row.status === 'unknown' ? 'absent' : row.status,
      remark: row.remark || (row.status === 'unknown' ? '签到时间内未签到' : ''),
    }));
    const saved = await saveSessionAttendance(user, locked.course_id, locked.course_session_id, { classId: locked.class_id, records });
    const absentStudents = new Set((saved.records || []).filter((row) => row.status === 'absent')
      .map((row) => String(row.userId || row.studentId || '')));
    for (const student of await rosterUsers(user.tenantId, locked.class_id)) {
      const absent = absentStudents.has(String(student.id));
      await notify({
        tenantId: user.tenantId, userId: student.id,
        title: absent ? '未签到：已生成补学任务和课件' : '课堂签到已结束',
        detail: absent ? '你本次未签到，已标记缺席并推送补学课件，请到“我的补学”查看并完成学习记录。'
          : saved.summary.absent ? `本次签到有 ${saved.summary.absent} 人缺席，请查看本人考勤。` : '本次签到已结束，请查看本人考勤。',
        eventType: 'attendance.checkin_closed', courseId: locked.course_id,
        entityType: 'attendance_checkin', entityId: locked.id,
        href: absent ? `#/s-learning?course=${encodeURIComponent(locked.course_id)}&session=${encodeURIComponent(locked.course_session_id)}&tab=remedial`
          : `#/s-home?course=${encodeURIComponent(locked.course_id)}&session=${encodeURIComponent(locked.course_session_id)}`,
        dedupeKey: `attendance-checkin:${locked.id}:closed:${student.id}`,
      });
    }
    return { alreadyFinalized: false, summary: saved.summary };
  });
  await auditCheckin(user, status === 'expired' ? 'expire' : 'close', checkinId, { courseId: checkin.course_id, classId: checkin.class_id });
  return { ...checkinDto(await get('SELECT * FROM attendance_checkins WHERE id = ? AND tenant_id = ?', checkinId, user.tenantId)), ...result };
}

export async function expireDueAttendanceCheckins(limit = 50) {
  const due = await all(`SELECT id FROM attendance_checkins
    WHERE status = 'open' AND expires_at <= now() ORDER BY expires_at, id LIMIT ?`, Math.min(Math.max(Number(limit) || 50, 1), 200));
  let finalized = 0;
  for (const row of due) {
    const actor = await publicUser(await get('SELECT * FROM users WHERE id = (SELECT created_by FROM attendance_checkins WHERE id = ?) AND tenant_id = (SELECT tenant_id FROM attendance_checkins WHERE id = ?)', row.id, row.id));
    if (!actor) continue;
    const result = await closeAttendanceCheckin(actor, row.id, { status: 'expired' });
    if (!result.alreadyFinalized) finalized += 1;
  }
  return finalized;
}

async function auditCheckin(user, action, checkinId, detail) {
  await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
    VALUES (?, ?, ?, ?, 'attendance_checkins', ?, ?)`, newId(), user.tenantId, user.id, action, checkinId, JSON.stringify(detail));
}
