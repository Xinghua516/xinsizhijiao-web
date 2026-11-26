import { createHash } from 'node:crypto';
import { config } from '../config.mjs';
import { createPlaybackUrl } from './object-storage.mjs';
import { HttpError } from '../auth.mjs';
import { transaction } from '../db.mjs';
import {
  all, auditBusiness, assertStudentOnSession, assertTeacherCourse, cleanText, get,
  isoTime, newId, parseDateTime, run,
} from './learning-common.mjs';
import { accessibleCourseIds, teacherCourseIds } from './authorization.mjs';
import { notify } from './notifications.mjs';

function keyFor(user, value, fingerprint) {
  const raw = String(value || '').trim() || fingerprint;
  if (raw.length < 8 || raw.length > 180) throw new HttpError(400, 'Idempotency-Key 必须为 8 到 180 个字符', 'INVALID_IDEMPOTENCY_KEY');
  return `${user.id}:${raw}`;
}

function assertFieldworkIdempotency(existing, request) {
  const stored = existing.request_json;
  if (stored.pointId !== request.pointId || stored.content !== request.content
    || JSON.stringify(stored.attachmentIds) !== JSON.stringify(request.attachmentIds)) {
    throw new HttpError(409, 'Idempotency-Key 已用于其他研学提交内容', 'IDEMPOTENCY_KEY_REUSED');
  }
  return existing.response_json;
}

function fieldworkSubmissionDto(row, pointId, routeVersion) {
  return { id: row.id, pointId, routeVersion, status: row.status, submittedAt: isoTime(row.submitted_at) };
}

async function routeWithVersion(user, routeId, { forWrite = false, draft = false } = {}) {
  const versionNo = draft ? 'COALESCE(r.draft_version_no, r.current_version_no)' : 'r.current_version_no';
  const route = await get(`SELECT r.*, v.id AS version_id, v.version_no, v.title, v.instructions, v.map_media_id
    FROM fieldwork_routes r JOIN fieldwork_route_versions v ON v.tenant_id = r.tenant_id
      AND v.route_id = r.id AND v.version_no = ${versionNo}
    WHERE r.id = ? AND r.tenant_id = ?`, routeId, user.tenantId);
  if (!route) throw new HttpError(404, '研学路线不存在', 'FIELDWORK_ROUTE_NOT_FOUND');
  if (forWrite) await assertTeacherCourse(user, route.course_id);
  else await accessibleCourseIds(user).then((ids) => {
    if (!ids.includes(route.course_id)) throw new HttpError(403, '无权访问该研学路线', 'FORBIDDEN');
  });
  return route;
}

async function pointRows(versionId) {
  return await all(`SELECT id, name, marker_x AS "markerX", marker_y AS "markerY", location_note AS "locationNote",
    prompt, sort_order AS "sortOrder" FROM fieldwork_points WHERE route_version_id = ? ORDER BY sort_order, id`, versionId);
}

async function insertFieldworkPoints(tenantId, versionId, points) {
  if (!points.length) return;
  const rows = points.map((point) => ({
    id: point.id, name: point.name, marker_x: point.markerX, marker_y: point.markerY,
    location_note: point.locationNote, prompt: point.prompt, sort_order: point.sortOrder,
  }));
  await run(`INSERT INTO fieldwork_points(id, tenant_id, route_version_id, name, marker_x, marker_y, location_note, prompt, sort_order)
    SELECT item.id, ?, ?, item.name, item.marker_x, item.marker_y, item.location_note, item.prompt, item.sort_order
    FROM jsonb_to_recordset(?::jsonb) AS item(
      id text, name text, marker_x numeric, marker_y numeric, location_note text, prompt text, sort_order integer
    )`, tenantId, versionId, JSON.stringify(rows));
}
async function routeDto(route, { includePoints = true } = {}) {
  const publicationRows = await all(`SELECT class_id, available_from, available_until, published_at
    FROM fieldwork_publications WHERE tenant_id = ? AND route_version_id = ? AND withdrawn_at IS NULL ORDER BY class_id`, route.tenant_id, route.version_id);
  const dto = {
    id: route.id, version: route.version_no, draftVersion: route.draft_version_no == null ? null : Number(route.draft_version_no),
    title: route.title, instructions: route.instructions,
    mapMediaId: route.map_media_id, status: route.status,
    publication: publicationRows.map((item) => ({ classId: item.class_id, availableFrom: isoTime(item.available_from), availableUntil: isoTime(item.available_until), publishedAt: isoTime(item.published_at) })),
  };
  if (includePoints) dto.points = await pointRows(route.version_id);
  return dto;
}

async function notifyFieldworkPublication(route, classIds, versionNo) {
  const students = await all(`SELECT DISTINCT u.id FROM users u
    JOIN class_members cm ON cm.tenant_id = u.tenant_id AND cm.user_id = u.id
    WHERE u.tenant_id = ? AND u.account_type = 'student' AND u.status = 'active'
      AND cm.class_id = ANY(?::text[]) ORDER BY u.id`, route.tenant_id, classIds);
  for (const student of students) {
    await notify({
      tenantId: route.tenant_id, userId: student.id,
      title: '研学路线已发布',
      detail: `研学路线「${route.title}」版本 ${versionNo} 已发布，请查看路线并完成调研。`,
      eventType: 'fieldwork.published', courseId: route.course_id,
      entityType: 'fieldwork_route', entityId: route.id,
      href: `#/s-learning?course=${encodeURIComponent(route.course_id)}&chapterId=${encodeURIComponent(route.chapter_id)}&routeId=${encodeURIComponent(route.id)}&tab=fieldwork`,
      dedupeKey: `fieldwork:route:${route.id}:publication:v${versionNo}`,
    });
  }
}

async function notifyFieldworkTeachers(route, submission, pointName, submissionVersion, resubmitted) {
  const team = await all(`SELECT DISTINCT u.id FROM users u
    WHERE u.tenant_id = ? AND u.account_type = 'teacher' AND u.status = 'active' AND (
      EXISTS (SELECT 1 FROM courses c WHERE c.id = ? AND c.tenant_id = u.tenant_id AND c.owner_id = u.id)
      OR EXISTS (SELECT 1 FROM course_members cm WHERE cm.course_id = ? AND cm.tenant_id = u.tenant_id
        AND cm.user_id = u.id AND cm.role IN ('teacher', 'ta'))
    ) ORDER BY u.id`, route.tenant_id, route.course_id, route.course_id);
  for (const teacher of team) {
    await notify({
      tenantId: route.tenant_id, userId: teacher.id,
      title: resubmitted ? '学生重新提交了研学记录' : '学生提交了研学记录',
      detail: `学生${submission.student_name ? ` ${submission.student_name}` : ''}${resubmitted ? '重新提交' : '提交'}了「${pointName}」的研学记录（第 ${submissionVersion} 版），请及时查看。`,
      eventType: resubmitted ? 'fieldwork.resubmitted' : 'fieldwork.submitted',
      courseId: route.course_id, entityType: 'fieldwork_submission', entityId: submission.id,
      href: `#/t-learning?course=${encodeURIComponent(route.course_id)}&chapterId=${encodeURIComponent(route.chapter_id)}&routeId=${encodeURIComponent(route.id)}&tab=fieldwork`,
      dedupeKey: `fieldwork:submission:${submission.id}:v${submissionVersion}`,
    });
  }
}

async function validatePoints(points) {
  if (!Array.isArray(points) || points.length < 1 || points.length > 100) throw new HttpError(422, '路线必须包含 1 到 100 个点位', 'INVALID_FIELDWORK_POINTS');
  return points.map((item, index) => {
    const markerX = Number(item.markerX); const markerY = Number(item.markerY);
    if (!Number.isFinite(markerX) || markerX < 0 || markerX > 1 || !Number.isFinite(markerY) || markerY < 0 || markerY > 1) {
      throw new HttpError(422, `第 ${index + 1} 个点位坐标必须在 0 到 1 之间`, 'INVALID_FIELDWORK_POINT');
    }
    return {
      id: newId(), name: cleanText(item.name, 180, '点位名称', { required: true }), markerX, markerY,
      locationNote: cleanText(item.locationNote || '', 2000, '位置说明'),
      prompt: cleanText(item.prompt, 4000, '调研要求', { required: true }), sortOrder: index,
    };
  });
}

async function assertMapMedia(user, courseId, mediaId) {
  const media = await get(`SELECT id, kind, ingest_status FROM media_assets
    WHERE id = ? AND tenant_id = ? AND course_id = ?`, mediaId, user.tenantId, courseId);
  if (!media || media.kind !== 'fieldwork_map' || media.ingest_status !== 'ready') throw new HttpError(422, '地图媒体不存在、未就绪或不属于本课程', 'INVALID_FIELDWORK_MAP');
}

export async function listFieldworkRoutes(user, courseId, chapterId) {
  const teacher = user.accountType === 'admin' || (await teacherCourseIds(user)).includes(courseId);
  if (!teacher && !(await accessibleCourseIds(user)).includes(courseId)) throw new HttpError(403, '无权访问该课程', 'FORBIDDEN');
  if (!await get(`SELECT id FROM course_chapters WHERE id = ? AND tenant_id = ? AND course_id = ?`, chapterId, user.tenantId, courseId)) throw new HttpError(404, '课程章节不存在', 'CHAPTER_NOT_FOUND');
  const rows = teacher
    ? await all(`SELECT r.*, v.id AS version_id, v.version_no, v.title, v.instructions, v.map_media_id
        FROM fieldwork_routes r JOIN fieldwork_route_versions v ON v.tenant_id = r.tenant_id
          AND v.route_id = r.id AND v.version_no = r.current_version_no
        WHERE r.tenant_id = ? AND r.course_id = ? AND r.chapter_id = ? AND r.status <> 'archived'
        ORDER BY r.updated_at DESC, r.id LIMIT 100`, user.tenantId, courseId, chapterId)
    : await all(`SELECT DISTINCT r.*, v.id AS version_id, v.version_no, v.title, v.instructions, v.map_media_id
        FROM fieldwork_routes r JOIN fieldwork_route_versions v ON v.tenant_id = r.tenant_id
          AND v.route_id = r.id AND v.version_no = r.current_version_no
        JOIN fieldwork_publications p ON p.tenant_id = r.tenant_id AND p.route_version_id = v.id
        JOIN class_members cm ON cm.class_id = p.class_id AND cm.user_id = ?
        JOIN classes cl ON cl.id = p.class_id AND cl.tenant_id = r.tenant_id AND cl.course_id = r.course_id
        WHERE r.tenant_id = ? AND r.course_id = ? AND r.chapter_id = ? AND r.status = 'published'
          AND p.withdrawn_at IS NULL AND (p.available_from IS NULL OR p.available_from <= now())
          AND (p.available_until IS NULL OR p.available_until > now())
        ORDER BY r.updated_at DESC, r.id LIMIT 100`, user.id, user.tenantId, courseId, chapterId);
  return { items: await Promise.all(rows.map((row) => routeDto(row))) };
}
export async function createFieldworkRoute(user, courseId, chapterId, payload) {
  await assertTeacherCourse(user, courseId);
  const chapter = await get(`SELECT id FROM course_chapters WHERE id = ? AND tenant_id = ? AND course_id = ? AND status = 'active'`, chapterId, user.tenantId, courseId);
  if (!chapter) throw new HttpError(404, '课程章节不存在', 'CHAPTER_NOT_FOUND');
  const title = cleanText(payload.title, 240, '路线标题', { required: true });
  const instructions = cleanText(payload.instructions || '', 10000, '路线说明');
  const points = await validatePoints(payload.points);
  const mapMediaId = cleanText(payload.mapMediaId, 180, '地图媒体', { required: true });
  await assertMapMedia(user, courseId, mapMediaId);
  const routeId = newId(); const versionId = newId();
  await transaction(async () => {
    await run(`INSERT INTO fieldwork_routes(id, tenant_id, course_id, chapter_id, owner_user_id, current_version_no)
      VALUES (?, ?, ?, ?, ?, 1)`, routeId, user.tenantId, courseId, chapterId, user.id);
    await run(`INSERT INTO fieldwork_route_versions(id, tenant_id, route_id, version_no, title, instructions, map_media_id, created_by, course_id)
      VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)`, versionId, user.tenantId, routeId, title, instructions, mapMediaId, user.id, courseId);
    await insertFieldworkPoints(user.tenantId, versionId, points);
    await auditBusiness(user, 'create', 'fieldwork_routes', routeId, { courseId, chapterId, version: 1, pointCount: points.length });
  });
  return await routeDto(await routeWithVersion(user, routeId, { forWrite: true }));
}

export async function updateFieldworkRoute(user, routeId, payload) {
  const route = await routeWithVersion(user, routeId, { forWrite: true });
  if (route.status === 'archived') throw new HttpError(409, '归档路线不能修改', 'ROUTE_ARCHIVED');
  const points = await validatePoints(payload.points);
  const title = cleanText(payload.title || route.title, 240, '路线标题', { required: true });
  const instructions = cleanText(payload.instructions ?? route.instructions, 10000, '路线说明');
  const mapMediaId = cleanText(payload.mapMediaId || route.map_media_id, 180, '地图媒体', { required: true });
  await assertMapMedia(user, route.course_id, mapMediaId);
  const versionNo = Math.max(Number(route.current_version_no), Number(route.draft_version_no) || 0) + 1;
  const versionId = newId();
  await transaction(async () => {
    const locked = await get('SELECT current_version_no, draft_version_no, status FROM fieldwork_routes WHERE id = ? AND tenant_id = ? FOR UPDATE', routeId, user.tenantId);
    if (!locked) throw new HttpError(404, '研学路线不存在', 'FIELDWORK_ROUTE_NOT_FOUND');
    if (locked.status === 'archived') throw new HttpError(409, '归档路线不能修改', 'ROUTE_ARCHIVED');
    if (Number(locked.current_version_no) !== Number(route.current_version_no)
      || (locked.draft_version_no == null ? null : Number(locked.draft_version_no)) !== (route.draft_version_no == null ? null : Number(route.draft_version_no))) {
      throw new HttpError(409, '路线已被其他教师更新，请刷新后重试', 'ROUTE_VERSION_CONFLICT');
    }
    await run(`INSERT INTO fieldwork_route_versions(id, tenant_id, route_id, version_no, title, instructions, map_media_id, created_by, course_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, versionId, user.tenantId, routeId, versionNo, title, instructions, mapMediaId, user.id, route.course_id);
    await insertFieldworkPoints(user.tenantId, versionId, points);
    await run(`UPDATE fieldwork_routes SET draft_version_no = ?, updated_at = now()
      WHERE id = ? AND tenant_id = ?`, versionNo, routeId, user.tenantId);
    await auditBusiness(user, 'update', 'fieldwork_routes', routeId, { version: versionNo, draft: true, pointCount: points.length });
  });
  return await routeDto(await routeWithVersion(user, routeId, { forWrite: true, draft: true }));
}

export async function publishFieldworkRoute(user, routeId, payload) {
  const route = await routeWithVersion(user, routeId, { forWrite: true, draft: true });
  if (route.status === 'archived') throw new HttpError(409, '归档路线不能发布', 'ROUTE_ARCHIVED');
  if (!route.map_media_id || !(await get(`SELECT id FROM media_assets
    WHERE id = ? AND tenant_id = ? AND course_id = ? AND ingest_status = 'ready'`, route.map_media_id, user.tenantId, route.course_id))) throw new HttpError(409, '路线地图尚未就绪', 'MAP_NOT_READY');
  const classIds = [...new Set((Array.isArray(payload.classIds) ? payload.classIds : []).map((id) => cleanText(id, 180, '班级 ID', { required: true })))];
  if (!classIds.length || classIds.length > 200) throw new HttpError(422, 'classIds 必须包含 1 到 200 个班级', 'INVALID_CLASS_IDS');
  const classes = await all(`SELECT id FROM classes WHERE tenant_id = ? AND course_id = ? AND id = ANY(?::text[])`, user.tenantId, route.course_id, classIds);
  if (classes.length !== classIds.length) throw new HttpError(422, '班级不属于路线课程', 'CLASS_SCOPE_MISMATCH');
  const from = payload.availableFrom ? parseDateTime(payload.availableFrom, 'availableFrom') : null;
  const until = payload.availableUntil ? parseDateTime(payload.availableUntil, 'availableUntil') : null;
  if (from && until && until <= from) throw new HttpError(422, '结束时间必须晚于开始时间', 'INVALID_AVAILABILITY_WINDOW');
  await transaction(async () => {
    const locked = await get('SELECT current_version_no, draft_version_no, status FROM fieldwork_routes WHERE id = ? AND tenant_id = ? FOR UPDATE', routeId, user.tenantId);
    if (!locked) throw new HttpError(404, '研学路线不存在', 'FIELDWORK_ROUTE_NOT_FOUND');
    if (locked.status === 'archived') throw new HttpError(409, '归档路线不能发布', 'ROUTE_ARCHIVED');
    if (Number(locked.current_version_no) !== Number(route.current_version_no)
      || (locked.draft_version_no == null ? null : Number(locked.draft_version_no)) !== (route.draft_version_no == null ? null : Number(route.draft_version_no))) {
      throw new HttpError(409, '路线版本已变化', 'ROUTE_VERSION_CONFLICT');
    }
    const versionNo = Number(locked.draft_version_no ?? locked.current_version_no);
    const version = await get(`SELECT id, map_media_id FROM fieldwork_route_versions
      WHERE tenant_id = ? AND route_id = ? AND version_no = ? FOR UPDATE`, user.tenantId, routeId, versionNo);
    if (!version) throw new HttpError(409, '路线版本已变化', 'ROUTE_VERSION_CONFLICT');
    if (!version.map_media_id || !(await get(`SELECT id FROM media_assets
      WHERE id = ? AND tenant_id = ? AND course_id = ? AND ingest_status = 'ready'`, version.map_media_id, user.tenantId, route.course_id))) {
      throw new HttpError(409, '路线地图尚未就绪', 'MAP_NOT_READY');
    }
    const publicationRows = classIds.map((classId) => ({ id: newId(), class_id: classId, available_from: from, available_until: until }));
    await run(`INSERT INTO fieldwork_publications(id, tenant_id, route_version_id, class_id, available_from, available_until, published_by, course_id)
      SELECT item.id, ?, ?, item.class_id, item.available_from, item.available_until, ?, ?
      FROM jsonb_to_recordset(?::jsonb) AS item(id text, class_id text, available_from timestamptz, available_until timestamptz)
      ON CONFLICT (route_version_id, class_id) WHERE withdrawn_at IS NULL
      DO UPDATE SET available_from = excluded.available_from, available_until = excluded.available_until,
        published_by = excluded.published_by, published_at = now()`, user.tenantId, version.id, user.id, route.course_id, JSON.stringify(publicationRows));
    await run(`UPDATE fieldwork_routes SET current_version_no = ?, draft_version_no = NULL, status = 'published', updated_at = now()
      WHERE id = ? AND tenant_id = ?`, versionNo, routeId, user.tenantId);
    await auditBusiness(user, 'publish', 'fieldwork_routes', routeId, { version: versionNo, classIds, availableFrom: from, availableUntil: until });
    await notifyFieldworkPublication(route, classIds, versionNo);
  });
  return await routeDto(await routeWithVersion(user, routeId, { forWrite: true }));
}

async function assertStudentRoute(user, route) {
  if (user.accountType !== 'student') throw new HttpError(403, '该操作仅限学生', 'FORBIDDEN');
  const classes = await all(`SELECT fp.class_id
    FROM fieldwork_routes r
    JOIN fieldwork_publications fp ON fp.tenant_id = r.tenant_id AND fp.route_version_id = ?
    JOIN classes cl ON cl.id = fp.class_id AND cl.tenant_id = r.tenant_id AND cl.course_id = r.course_id
    JOIN class_members cm ON cm.class_id = cl.id AND cm.user_id = ?
    WHERE r.tenant_id = ? AND r.id = ? AND r.current_version_no = ? AND r.status = 'published' AND fp.withdrawn_at IS NULL
      AND (fp.available_from IS NULL OR fp.available_from <= now()) AND (fp.available_until IS NULL OR fp.available_until > now())`,
  route.version_id, user.id, user.tenantId, route.id, route.version_no);
  if (!classes.length) throw new HttpError(404, '路线当前未向你发布', 'ROUTE_NOT_AVAILABLE');
  return classes;
}

export async function getFieldworkSelection(user, routeId) {
  const route = await routeWithVersion(user, routeId);
  await assertStudentRoute(user, route);
  const selection = await get(`SELECT s.updated_at,
    ARRAY(SELECT sp.point_id FROM fieldwork_selection_points sp
      JOIN fieldwork_points p ON p.tenant_id = sp.tenant_id AND p.route_version_id = sp.route_version_id AND p.id = sp.point_id
      WHERE sp.tenant_id = s.tenant_id AND sp.route_version_id = s.route_version_id AND sp.selection_id = s.id
      ORDER BY p.sort_order, p.id) AS point_ids
    FROM fieldwork_selections s WHERE s.tenant_id = ? AND s.route_version_id = ? AND s.student_user_id = ?`,
  user.tenantId, route.version_id, user.id);
  return { routeId, routeVersion: route.version_no, pointIds: selection?.point_ids ?? [], updatedAt: isoTime(selection?.updated_at) };
}

export async function playbackFieldworkMap(user, routeId) {
  const route = await routeWithVersion(user, routeId);
  const managesCourse = (user.accountType === 'teacher' || user.accountType === 'admin') && (await teacherCourseIds(user)).includes(route.course_id);
  if (!managesCourse) await assertStudentRoute(user, route);
  const media = await get(`SELECT f.storage_key, f.status AS file_status, m.ingest_status
    FROM fieldwork_routes r JOIN fieldwork_route_versions v ON v.tenant_id = r.tenant_id AND v.route_id = r.id AND v.version_no = r.current_version_no
    JOIN media_assets m ON m.tenant_id = r.tenant_id AND m.course_id = r.course_id AND m.id = v.map_media_id AND m.kind = 'fieldwork_map'
    JOIN files f ON f.tenant_id = m.tenant_id AND f.id = m.file_id
    WHERE r.tenant_id = ? AND r.id = ? AND v.id = ?`, user.tenantId, route.id, route.version_id);
  if (media?.ingest_status !== 'ready' || media.file_status !== 'ready') throw new HttpError(409, '路线地图尚未就绪', 'MAP_NOT_READY');
  const ttl = Math.min(900, Math.max(30, Number(config.objectStoragePlaybackTtlSeconds) || 300));
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  const url = createPlaybackUrl(media.storage_key);
  if (!url) throw new HttpError(503, '对象存储未配置', 'MEDIA_STORAGE_NOT_CONFIGURED');
  return { url, expiresAt };
}

export async function setFieldworkSelection(user, routeId, pointIds) {
  const route = await routeWithVersion(user, routeId);
  await assertStudentRoute(user, route);
  if (!Array.isArray(pointIds) || pointIds.length > 100 || new Set(pointIds).size !== pointIds.length) throw new HttpError(422, 'pointIds 格式无效', 'INVALID_SELECTION');
  const ids = pointIds.map((id) => cleanText(id, 180, '点位 ID', { required: true }));
  if (ids.length) {
    const points = await all(`SELECT id FROM fieldwork_points WHERE tenant_id = ? AND route_version_id = ? AND id = ANY(?::text[])`, user.tenantId, route.version_id, ids);
    if (points.length !== ids.length) throw new HttpError(422, '选择包含其他路线版本的点位', 'INVALID_SELECTION');
  }
  const selectionId = newId();
  await transaction(async () => {
    await run(`INSERT INTO fieldwork_selections(id, tenant_id, route_version_id, student_user_id)
      VALUES (?, ?, ?, ?) ON CONFLICT (route_version_id, student_user_id)
      DO UPDATE SET updated_at = now()`, selectionId, user.tenantId, route.version_id, user.id);
    const selection = await get(`SELECT id FROM fieldwork_selections WHERE route_version_id = ? AND student_user_id = ? FOR UPDATE`, route.version_id, user.id);
    await run('DELETE FROM fieldwork_selection_points WHERE selection_id = ?', selection.id);
    if (ids.length) await run(`INSERT INTO fieldwork_selection_points(tenant_id, route_version_id, selection_id, point_id)
      SELECT ?, ?, ?, selected.point_id FROM unnest(?::text[]) AS selected(point_id)`, user.tenantId, route.version_id, selection.id, ids);
    await auditBusiness(user, 'select_points', 'fieldwork_selections', selection.id, { routeId, pointCount: ids.length });
  });
  return { routeId, routeVersion: route.version_no, pointIds: ids };
}

export async function submitFieldwork(user, pointId, payload, headerIdempotencyKey = '') {
  if (user.accountType !== 'student') throw new HttpError(403, '该操作仅限学生', 'FORBIDDEN');
  const content = cleanText(payload.content, 40000, '调研内容', { required: true });
  const attachmentIds = Array.isArray(payload.attachmentIds) ? [...new Set(payload.attachmentIds.map((id) => cleanText(id, 180, '附件 ID', { required: true })))] : [];
  const request = { pointId, content, attachmentIds: [...attachmentIds].sort() };
  const fingerprint = createHash('sha256').update(JSON.stringify(request)).digest('hex');
  const idem = keyFor(user, headerIdempotencyKey || payload.idempotencyKey, fingerprint);
  const prior = await get(`SELECT request_json, response_json FROM fieldwork_idempotency_keys
    WHERE tenant_id = ? AND student_user_id = ? AND idempotency_key = ?`, user.tenantId, user.id, idem);
  if (prior) return assertFieldworkIdempotency(prior, request);

  if (attachmentIds.length > 10) throw new HttpError(422, '附件最多 10 个', 'TOO_MANY_ATTACHMENTS');
  const point = await get(`SELECT p.*, v.route_id, v.version_no, r.course_id, r.chapter_id
    FROM fieldwork_points p JOIN fieldwork_route_versions v ON v.id = p.route_version_id
    JOIN fieldwork_routes r ON r.id = v.route_id
    WHERE p.id = ? AND p.tenant_id = ?`, pointId, user.tenantId);
  if (!point) throw new HttpError(404, '研学点位不存在', 'POINT_NOT_FOUND');
  const route = { id: point.route_id, tenant_id: point.tenant_id, version_id: point.route_version_id, version_no: point.version_no, course_id: point.course_id };
  await assertStudentRoute(user, route);
  if (attachmentIds.length) {
    const files = await all(`SELECT id FROM files WHERE tenant_id = ? AND owner_id = ? AND status = 'ready' AND id = ANY(?::text[])`, user.tenantId, user.id, attachmentIds);
    if (files.length !== attachmentIds.length) throw new HttpError(422, '附件不存在、未就绪或不属于本人', 'INVALID_ATTACHMENT');
  }

  const submissionId = newId();
  let result = null;
  let submissionVersion = 1;
  let resubmitted = false;
  try {
    await transaction(async () => {
      const current = await get(`SELECT r.id AS route_id, r.current_version_no, r.status,
          v.id AS version_id, v.version_no, p.id AS point_id
        FROM fieldwork_routes r
        JOIN fieldwork_route_versions v ON v.tenant_id = r.tenant_id AND v.route_id = r.id
          AND v.version_no = r.current_version_no
        JOIN fieldwork_points p ON p.tenant_id = v.tenant_id AND p.route_version_id = v.id AND p.id = ?
        WHERE r.tenant_id = ? AND r.id = ?
        FOR UPDATE OF r, v`, pointId, user.tenantId, point.route_id);
      if (!current || current.version_id !== point.route_version_id || current.status !== 'published') {
        throw new HttpError(409, '研学点位不属于当前发布版本', 'FIELDWORK_POINT_NOT_AVAILABLE');
      }
      await assertStudentRoute(user, {
        id: current.route_id, version_id: current.version_id, version_no: current.version_no, course_id: point.course_id,
      });
      const history = await get(`SELECT request_json, response_json FROM fieldwork_idempotency_keys
        WHERE tenant_id = ? AND student_user_id = ? AND idempotency_key = ? FOR UPDATE`, user.tenantId, user.id, idem);
      if (history) {
        result = assertFieldworkIdempotency(history, request);
        return;
      }

      const selection = await get(`SELECT id FROM fieldwork_selections
        WHERE tenant_id = ? AND route_version_id = ? AND student_user_id = ? FOR UPDATE`,
        user.tenantId, current.version_id, user.id);
      const selected = selection ? await get(`SELECT point_id FROM fieldwork_selection_points
        WHERE tenant_id = ? AND route_version_id = ? AND selection_id = ? AND point_id = ? FOR UPDATE`,
        user.tenantId, current.version_id, selection.id, pointId) : null;
      if (!selected) throw new HttpError(403, '只能提交本人当前版本已选择的研学点位', 'FIELDWORK_POINT_NOT_SELECTED');

      const existing = await get(`SELECT * FROM fieldwork_submissions
        WHERE tenant_id = ? AND route_version_id = ? AND point_id = ? AND student_user_id = ? FOR UPDATE`,
        user.tenantId, current.version_id, pointId, user.id);
      if (existing) {
        if (existing.status !== 'needs_revision') throw new HttpError(409, '该点位已提交；如需重交，请先由教师退回修改', 'SUBMISSION_ALREADY_EXISTS');
        const history = await get(`SELECT COUNT(*)::int AS count FROM fieldwork_idempotency_keys
          WHERE tenant_id = ? AND student_user_id = ? AND submission_id = ?`,
        user.tenantId, user.id, existing.id);
        submissionVersion = Number(history.count) + 1;
        resubmitted = true;
        await run(`UPDATE fieldwork_submissions SET content = ?, status = 'submitted',
          submitted_at = now(), updated_at = now() WHERE id = ? AND tenant_id = ?`, content, existing.id, user.tenantId);
        await run('DELETE FROM fieldwork_submission_files WHERE submission_id = ?', existing.id);
        for (const fileId of attachmentIds) await run('INSERT INTO fieldwork_submission_files(tenant_id, submission_id, file_id) VALUES (?, ?, ?)', user.tenantId, existing.id, fileId);
        await auditBusiness(user, 'resubmit', 'fieldwork_submissions', existing.id, {
          pointId, routeVersion: current.version_no, attachmentCount: attachmentIds.length, previousStatus: 'needs_revision',
        });
        result = fieldworkSubmissionDto(await get('SELECT * FROM fieldwork_submissions WHERE id = ? AND tenant_id = ?', existing.id, user.tenantId), pointId, current.version_no);
      } else {
        await run(`INSERT INTO fieldwork_submissions(id, tenant_id, route_version_id, point_id, student_user_id, content, idempotency_key)
          VALUES (?, ?, ?, ?, ?, ?, ?)`, submissionId, user.tenantId, current.version_id, pointId, user.id, content, idem);
        for (const fileId of attachmentIds) await run('INSERT INTO fieldwork_submission_files(tenant_id, submission_id, file_id) VALUES (?, ?, ?)', user.tenantId, submissionId, fileId);
        await auditBusiness(user, 'submit', 'fieldwork_submissions', submissionId, { pointId, routeVersion: current.version_no, attachmentCount: attachmentIds.length });
        result = fieldworkSubmissionDto(await get('SELECT * FROM fieldwork_submissions WHERE id = ? AND tenant_id = ?', submissionId, user.tenantId), pointId, current.version_no);
      }
      await run(`INSERT INTO fieldwork_idempotency_keys(tenant_id, student_user_id, idempotency_key,
          request_json, response_json, submission_id) VALUES (?, ?, ?, ?::jsonb, ?::jsonb, ?)`,
      user.tenantId, user.id, idem, JSON.stringify(request), JSON.stringify(result), result.id);
      const submission = await get(`SELECT s.*, u.name AS student_name FROM fieldwork_submissions s
        JOIN users u ON u.id = s.student_user_id AND u.tenant_id = s.tenant_id
        WHERE s.id = ? AND s.tenant_id = ?`, result.id, user.tenantId);
      await notifyFieldworkTeachers(route, submission, point.name, submissionVersion, resubmitted);
    });
  } catch (error) {
    if (error.code === '23505') {
      const replay = await get(`SELECT request_json, response_json FROM fieldwork_idempotency_keys
        WHERE tenant_id = ? AND student_user_id = ? AND idempotency_key = ?`, user.tenantId, user.id, idem);
      if (replay) return assertFieldworkIdempotency(replay, request);
      throw new HttpError(409, '该点位已提交；如需重交，请先由教师退回修改', 'SUBMISSION_ALREADY_EXISTS');
    }
    throw error;
  }
  return result;
}

export async function listMyFieldworkSubmissions(user, routeId) {
  if (user.accountType !== 'student') throw new HttpError(403, '该接口仅限学生读取本人研学提交', 'FORBIDDEN');
  const route = await get('SELECT id, current_version_no FROM fieldwork_routes WHERE id = ? AND tenant_id = ?', routeId, user.tenantId);
  if (!route) throw new HttpError(404, '研学路线不存在', 'FIELDWORK_ROUTE_NOT_FOUND');
  const rows = await all(`SELECT s.*, p.name AS point_name, v.version_no, v.title AS route_title,
      r.current_version_no
    FROM fieldwork_submissions s
    JOIN fieldwork_route_versions v ON v.id = s.route_version_id AND v.tenant_id = s.tenant_id
    JOIN fieldwork_routes r ON r.id = v.route_id AND r.tenant_id = v.tenant_id
    JOIN fieldwork_points p ON p.id = s.point_id AND p.tenant_id = s.tenant_id AND p.route_version_id = v.id
    WHERE r.tenant_id = ? AND r.id = ? AND s.student_user_id = ?
    ORDER BY v.version_no DESC, s.submitted_at DESC, s.id DESC LIMIT 500`, user.tenantId, routeId, user.id);
  const ids = rows.map((row) => row.id);
  const [files, reviews] = await Promise.all([
    ids.length ? all(`SELECT sf.submission_id, f.id, f.name, f.mime, f.size
      FROM fieldwork_submission_files sf JOIN files f ON f.id = sf.file_id AND f.tenant_id = sf.tenant_id
      WHERE sf.tenant_id = ? AND sf.submission_id = ANY(?::text[]) AND f.status = 'ready' ORDER BY f.name, f.id`,
    user.tenantId, ids) : [],
    ids.length ? all(`SELECT DISTINCT ON (submission_id) id, submission_id, status, feedback, reviewer_user_id, created_at
      FROM fieldwork_reviews WHERE tenant_id = ? AND submission_id = ANY(?::text[])
      ORDER BY submission_id, created_at DESC, id DESC`, user.tenantId, ids) : [],
  ]);
  const fileMap = new Map();
  for (const file of files) {
    fileMap.set(file.submission_id, [...(fileMap.get(file.submission_id) || []), {
      id: file.id, name: file.name, mimeType: file.mime, sizeBytes: file.size,
      downloadUrl: `/api/fieldwork-submissions/${encodeURIComponent(file.submission_id)}/attachments/${encodeURIComponent(file.id)}/download`,
    }]);
  }
  const reviewMap = new Map(reviews.map((review) => [review.submission_id, review]));
  return { items: rows.map((row) => {
    const review = reviewMap.get(row.id);
    return {
      id: row.id, routeId, routeTitle: row.route_title, routeVersion: row.version_no,
      isCurrentVersion: Number(row.version_no) === Number(row.current_version_no),
      pointId: row.point_id, pointName: row.point_name, content: row.content,
      attachments: fileMap.get(row.id) || [], status: row.status, submittedAt: isoTime(row.submitted_at),
      review: review ? {
        id: review.id, status: review.status, feedback: review.feedback,
        reviewerId: review.reviewer_user_id, createdAt: isoTime(review.created_at),
      } : null,
    };
  }) };
}

export async function listFieldworkSubmissions(user, routeId, filters = {}) {
  const route = await routeWithVersion(user, routeId, { forWrite: true });
  if (filters.classId) {
    if (!await get('SELECT id FROM classes WHERE id = ? AND tenant_id = ? AND course_id = ?', filters.classId, user.tenantId, route.course_id)) throw new HttpError(404, '班级不存在', 'CLASS_NOT_FOUND');
  }
  const rows = await all(`SELECT s.*, u.name AS student_name, p.name AS point_name, v.version_no
    FROM fieldwork_submissions s JOIN users u ON u.id = s.student_user_id AND u.tenant_id = s.tenant_id
    JOIN fieldwork_points p ON p.id = s.point_id AND p.tenant_id = s.tenant_id
    JOIN fieldwork_route_versions v ON v.id = s.route_version_id AND v.tenant_id = s.tenant_id
    WHERE s.tenant_id = ? AND v.route_id = ? AND (?::text IS NULL OR p.id = ?)
      AND (?::text IS NULL OR EXISTS (SELECT 1 FROM fieldwork_publications fp JOIN class_members cm ON cm.class_id = fp.class_id
        WHERE fp.route_version_id = s.route_version_id AND fp.class_id = ? AND cm.user_id = s.student_user_id))
    ORDER BY s.submitted_at DESC, s.id DESC LIMIT 500`, user.tenantId, routeId, filters.pointId || null, filters.pointId || null, filters.classId || null, filters.classId || null);
  const ids = rows.map((row) => row.id);
  const [fileRows, reviews] = await Promise.all([
    ids.length ? all(`SELECT sf.submission_id, f.id, f.name, f.mime, f.size FROM fieldwork_submission_files sf
      JOIN files f ON f.id = sf.file_id AND f.tenant_id = sf.tenant_id WHERE sf.tenant_id = ? AND sf.submission_id = ANY(?::text[]) ORDER BY f.name`, user.tenantId, ids) : [],
    ids.length ? all(`SELECT DISTINCT ON (submission_id) submission_id, status, feedback, reviewer_user_id, created_at
      FROM fieldwork_reviews WHERE tenant_id = ? AND submission_id = ANY(?::text[]) ORDER BY submission_id, created_at DESC, id DESC`, user.tenantId, ids) : [],
  ]);
  const fileMap = new Map();
  for (const item of fileRows) {
    fileMap.set(item.submission_id, [...(fileMap.get(item.submission_id) || []), {
      id: item.id, name: item.name, mimeType: item.mime, sizeBytes: item.size,
      downloadUrl: `/api/fieldwork-submissions/${encodeURIComponent(item.submission_id)}/attachments/${encodeURIComponent(item.id)}/download`,
    }]);
  }
  const reviewMap = new Map(reviews.map((item) => [item.submission_id, item]));
  return { items: rows.map((row) => {
    const review = reviewMap.get(row.id);
    return {
      id: row.id, studentId: row.student_user_id, studentName: row.student_name,
      pointId: row.point_id, pointName: row.point_name, routeVersion: row.version_no,
      content: row.content, attachments: fileMap.get(row.id) || [], status: row.status,
      submittedAt: isoTime(row.submitted_at),
      review: review ? { status: review.status, feedback: review.feedback, reviewerId: review.reviewer_user_id, createdAt: isoTime(review.created_at) } : null,
    };
  }) };
}

export async function getFieldworkSubmissionFile(user, submissionId, fileId) {
  const submission = await get(`SELECT s.*, r.course_id FROM fieldwork_submissions s
    JOIN fieldwork_route_versions v ON v.id = s.route_version_id AND v.tenant_id = s.tenant_id
    JOIN fieldwork_routes r ON r.id = v.route_id AND r.tenant_id = s.tenant_id
    WHERE s.id = ? AND s.tenant_id = ?`, submissionId, user.tenantId);
  if (!submission) throw new HttpError(404, '研学提交记录不存在', 'FIELDWORK_SUBMISSION_NOT_FOUND');
  const owns = submission.student_user_id === user.id;
  const manages = user.accountType === 'admin' || (user.accountType === 'teacher' && (await teacherCourseIds(user)).includes(submission.course_id));
  if (!owns && !manages) throw new HttpError(403, '无权读取该研学附件', 'FORBIDDEN');
  const file = await get(`SELECT f.* FROM files f JOIN fieldwork_submission_files sf ON sf.file_id = f.id AND sf.tenant_id = f.tenant_id
    WHERE sf.submission_id = ? AND sf.file_id = ? AND f.tenant_id = ? AND f.status = 'ready'`, submissionId, fileId, user.tenantId);
  if (!file) throw new HttpError(404, '研学附件不存在', 'FIELDWORK_ATTACHMENT_NOT_FOUND');
  await auditBusiness(user, 'download', 'fieldwork_submission_files', fileId, { submissionId });
  return file;
}

export async function reviewFieldworkSubmission(user, submissionId, payload) {
  const submission = await get(`SELECT s.*, r.id AS route_id, r.course_id, r.chapter_id FROM fieldwork_submissions s
    JOIN fieldwork_route_versions v ON v.id = s.route_version_id AND v.tenant_id = s.tenant_id
    JOIN fieldwork_routes r ON r.id = v.route_id AND r.tenant_id = s.tenant_id
    WHERE s.id = ? AND s.tenant_id = ?`, submissionId, user.tenantId);
  if (!submission) throw new HttpError(404, '研学提交不存在', 'SUBMISSION_NOT_FOUND');
  await assertTeacherCourse(user, submission.course_id);
  const status = String(payload.status || '');
  if (!['reviewed','needs_revision'].includes(status)) throw new HttpError(422, 'status 必须为 reviewed 或 needs_revision', 'INVALID_REVIEW_STATUS');
  const feedback = cleanText(payload.feedback || '', 10000, '教师反馈');
  await transaction(async () => {
    const locked = await get('SELECT status FROM fieldwork_submissions WHERE id = ? AND tenant_id = ? FOR UPDATE', submissionId, user.tenantId);
    if (!locked) throw new HttpError(404, '研学提交不存在', 'SUBMISSION_NOT_FOUND');
    if (locked.status === 'reviewed' && status === 'needs_revision') throw new HttpError(409, '已完成的提交不能直接退回；请执行受控更正流程', 'REVIEW_STATE_CONFLICT');
    const reviewId = newId();
    await run(`INSERT INTO fieldwork_reviews(id, tenant_id, submission_id, reviewer_user_id, status, feedback)
      VALUES (?, ?, ?, ?, ?, ?)`, reviewId, user.tenantId, submissionId, user.id, status, feedback);
    await run(`UPDATE fieldwork_submissions SET status = ?, updated_at = now() WHERE id = ? AND tenant_id = ?`, status, submissionId, user.tenantId);
    await auditBusiness(user, 'review', 'fieldwork_submissions', submissionId, { status });
    await notify({
      tenantId: user.tenantId, userId: submission.student_user_id,
      title: status === 'needs_revision' ? '研学记录需要补充' : '研学记录已审核',
      detail: status === 'needs_revision' ? '教师已反馈修改意见，请查看后重新提交。' : '教师已完成研学记录审核，请查看反馈。',
      eventType: `fieldwork.${status}`, courseId: submission.course_id,
      entityType: 'fieldwork_submission', entityId: submissionId,
      href: `#/s-learning?course=${encodeURIComponent(submission.course_id)}&chapterId=${encodeURIComponent(submission.chapter_id)}&routeId=${encodeURIComponent(submission.route_id)}&tab=fieldwork`,
      dedupeKey: `fieldwork:submission:${submissionId}:review:${reviewId}`,
    });
  });
  const row = await get(`SELECT s.id, s.status, s.updated_at FROM fieldwork_submissions s WHERE s.id = ? AND s.tenant_id = ?`, submissionId, user.tenantId);
  return { id: row.id, status: row.status, updatedAt: isoTime(row.updated_at) };
}
