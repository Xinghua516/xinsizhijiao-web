import path from 'node:path';
import { config } from '../config.mjs';
import { HttpError } from '../auth.mjs';
import { transaction } from '../db.mjs';
import {
  all, auditBusiness, assertCourseAccess, assertTeacherCourse,
  cleanText, courseSession, get, isoTime, newId, now, parseDateTime, positiveInteger, run,
} from './learning-common.mjs';
import { createPlaybackUrl, createUploadUrl, headObject, objectStorageReady } from './object-storage.mjs';
import { teacherCourseIds } from './authorization.mjs';
import { assertStorageQuota } from './storage-quota.mjs';

const videoTypes = new Set(['video/mp4']);
const mapTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const videoExtensions = new Set(['.mp4']);
const mapExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const uploadTtl = () => Math.min(900, Math.max(60, Number(config.objectStorageUploadTtlSeconds) || 600));

function normalizeKind(value) {
  if (value === 'map') return 'fieldwork_map';
  if (value === 'video' || value === 'fieldwork_map') return value;
  throw new HttpError(422, 'kind 仅支持 video 或 fieldwork_map', 'INVALID_MEDIA_KIND');
}

function toMediaDto(row, publications = []) {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    sourceType: row.source_url ? 'link' : 'upload',
    status: row.ingest_status,
    chapterId: row.chapter_id,
    courseSessionId: row.course_session_id,
    durationSeconds: row.duration_seconds,
    createdAt: isoTime(row.created_at),
    publication: publications.map((item) => ({
      classId: item.class_id,
      availableFrom: isoTime(item.available_from),
      availableUntil: isoTime(item.available_until),
      publishedAt: isoTime(item.published_at),
    })),
  };
}

async function mediaRow(mediaId, tenantId) {
  const row = await get(`SELECT m.*, f.storage_key, f.size AS file_size, f.mime AS file_mime, f.status AS file_status
    FROM media_assets m LEFT JOIN files f ON f.id = m.file_id AND f.tenant_id = m.tenant_id
    WHERE m.id = ? AND m.tenant_id = ?`, mediaId, tenantId);
  if (!row) throw new HttpError(404, '媒体不存在', 'MEDIA_NOT_FOUND');
  return row;
}

async function assertCanReadMedia(user, media, { requirePublished = true } = {}) {
  await assertCourseAccess(user, media.course_id);
  if (user.accountType === 'admin' || (await teacherCourseIds(user)).includes(media.course_id)) return { teacher: true, publications: [] };
  if (user.accountType !== 'student') throw new HttpError(403, '无权访问媒体', 'FORBIDDEN');
  if (!requirePublished) return { teacher: false, publications: [] };
  const publications = await all(`SELECT mp.* FROM media_publications mp
    JOIN class_members cm ON cm.class_id = mp.class_id AND cm.user_id = ?
    WHERE mp.tenant_id = ? AND mp.media_id = ? AND mp.unpublished_at IS NULL
      AND (mp.available_from IS NULL OR mp.available_from <= now())
      AND (mp.available_until IS NULL OR mp.available_until > now())`, user.id, user.tenantId, media.id);
  if (!publications.length) throw new HttpError(404, '媒体未发布或当前不可见', 'MEDIA_NOT_FOUND');
  return { teacher: false, publications };
}

export async function listCourseChapters(user, courseId) {
  await assertCourseAccess(user, courseId);
  const rows = await all(`SELECT id, course_id AS "courseId", code, title, sort_order AS "sortOrder", status
    FROM course_chapters WHERE tenant_id = ? AND course_id = ? AND status = 'active'
    ORDER BY sort_order, id`, user.tenantId, courseId);
  return { items: rows };
}

export async function createCourseChapter(user, courseId, payload) {
  await assertTeacherCourse(user, courseId);
  const code = cleanText(payload.code, 80, '章节代码', { required: true });
  const title = cleanText(payload.title, 240, '章节名称', { required: true });
  const sortOrder = Number(payload.sortOrder ?? 0);
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100000) throw new HttpError(400, 'sortOrder 无效', 'VALIDATION_ERROR');
  const id = newId();
  try {
    await transaction(async () => {
      await run(`INSERT INTO course_chapters(id, tenant_id, course_id, code, title, sort_order, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)`, id, user.tenantId, courseId, code, title, sortOrder, user.id);
      await auditBusiness(user, 'create', 'course_chapters', id, { courseId, code, sortOrder });
    });
  } catch (error) {
    if (error.code === '23505') throw new HttpError(409, '章节代码已存在', 'CHAPTER_EXISTS');
    throw error;
  }
  return await get('SELECT id, course_id AS "courseId", code, title, sort_order AS "sortOrder", status FROM course_chapters WHERE id = ?', id);
}

export async function createMediaUploadIntent(user, courseId, payload) {
  await assertTeacherCourse(user, courseId);
  if (!objectStorageReady()) throw new HttpError(503, '视频对象存储未配置', 'MEDIA_STORAGE_NOT_CONFIGURED');
  const kind = normalizeKind(payload.kind);
  const name = path.basename(cleanText(payload.fileName, 180, '文件名', { required: true }));
  const mime = cleanText(payload.mimeType, 120, 'MIME 类型', { required: true }).toLowerCase();
  const size = Number(payload.sizeBytes);
  const checksumSha256 = String(payload.checksumSha256 || '').trim().toLowerCase();
  if (checksumSha256 && !/^[a-f0-9]{64}$/.test(checksumSha256)) throw new HttpError(400, 'checksumSha256 必须是 64 位 SHA-256 十六进制', 'INVALID_CHECKSUM');
  if (!Number.isSafeInteger(size) || size < 1 || size > config.mediaMaxBytes) throw new HttpError(413, `文件大小不能超过 ${config.mediaMaxBytes} 字节`, 'MEDIA_TOO_LARGE');
  const extension = path.extname(name).toLowerCase();
  const allowedTypes = kind === 'video' ? videoTypes : mapTypes;
  const allowedExtensions = kind === 'video' ? videoExtensions : mapExtensions;
  if (!allowedTypes.has(mime) || !allowedExtensions.has(extension)) throw new HttpError(415, '文件类型与扩展名不受支持或不匹配', 'UNSUPPORTED_MEDIA_TYPE');

  let chapterId = payload.chapterId ? cleanText(payload.chapterId, 160, 'chapterId', { required: true }) : null;
  if (chapterId && !await get(`SELECT id FROM course_chapters WHERE id = ? AND tenant_id = ? AND course_id = ? AND status = 'active'`, chapterId, user.tenantId, courseId)) {
    throw new HttpError(422, '章节不属于该课程或已归档', 'CHAPTER_SCOPE_MISMATCH');
  }
  const courseSessionId = payload.courseSessionId ? cleanText(payload.courseSessionId, 160, 'courseSessionId', { required: true }) : null;
  if (courseSessionId) await courseSession(user, courseId, courseSessionId);
  const title = cleanText(payload.title || name.replace(/\.[^.]+$/, ''), 240, '标题', { required: true });
  const id = newId();
  const fileId = newId();
  const extensionSafe = extension.replace(/[^a-z0-9.]/g, '') || '.bin';
  const storageKey = `${user.tenantId}/${new Date().toISOString().slice(0, 7).replace('-', '/')}/${id}${extensionSafe}`;
  const createdAt = now();
  const uploadUrl = createUploadUrl(storageKey, mime, checksumSha256);
  if (!uploadUrl) throw new HttpError(503, '对象存储签名配置不可用', 'MEDIA_STORAGE_NOT_CONFIGURED');
  await transaction(async () => {
    await get('SELECT pg_advisory_xact_lock(hashtext(?))', `storage-quota:${user.tenantId}`);
    await assertStorageQuota(user.tenantId, size);
    await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key, storage_backend, status, checksum_sha256, upload_expires_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 's3', 'pending', ?, ?, ?)` , fileId, user.tenantId, user.id, name, mime, size, storageKey, checksumSha256,
      new Date(Date.now() + uploadTtl() * 1000).toISOString(), createdAt);
    await run(`INSERT INTO media_assets(id, tenant_id, course_id, chapter_id, course_session_id, file_id, kind, title, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, user.tenantId, courseId, chapterId, courseSessionId, fileId, kind, title, user.id);
    await auditBusiness(user, 'create_upload_intent', 'media_assets', id, { courseId, kind, sizeBytes: size, mimeType: mime });
  });
  return {
    mediaId: id,
    upload: { method: 'PUT', url: uploadUrl, headers: { 'Content-Type': mime, ...(checksumSha256 ? { 'x-amz-checksum-sha256': Buffer.from(checksumSha256, 'hex').toString('base64') } : {}) }, expiresAt: new Date(Date.now() + uploadTtl() * 1000).toISOString() },
    maxBytes: config.mediaMaxBytes,
  };
}

function normalizeMediaLink(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.length > 2048) throw new HttpError(422, '视频链接长度必须在 1 到 2048 个字符之间', 'INVALID_MEDIA_URL');
  let parsed;
  try { parsed = new URL(raw); } catch { throw new HttpError(422, '视频链接格式无效', 'INVALID_MEDIA_URL'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new HttpError(422, '视频链接必须是无需凭据的 HTTPS 地址', 'INVALID_MEDIA_URL');
  }
  return parsed.toString();
}

export async function createMediaLink(user, courseId, payload = {}) {
  await assertTeacherCourse(user, courseId);
  const kind = normalizeKind(payload.kind || 'video');
  if (kind !== 'video') throw new HttpError(422, '仅课程视频支持链接方式', 'INVALID_MEDIA_KIND');
  const sourceUrl = normalizeMediaLink(payload.url);
  let chapterId = payload.chapterId ? cleanText(payload.chapterId, 160, 'chapterId', { required: true }) : null;
  if (chapterId && !await get(`SELECT id FROM course_chapters WHERE id = ? AND tenant_id = ? AND course_id = ? AND status = 'active'`, chapterId, user.tenantId, courseId)) {
    throw new HttpError(422, '章节不属于该课程或已归档', 'CHAPTER_SCOPE_MISMATCH');
  }
  const courseSessionId = payload.courseSessionId ? cleanText(payload.courseSessionId, 160, 'courseSessionId', { required: true }) : null;
  if (courseSessionId) await courseSession(user, courseId, courseSessionId);
  const title = cleanText(payload.title || new URL(sourceUrl).hostname, 240, '标题', { required: true });
  const id = newId();
  await transaction(async () => {
    await run(`INSERT INTO media_assets(id, tenant_id, course_id, chapter_id, course_session_id, file_id, source_url, kind, title, ingest_status, created_by)
      VALUES (?, ?, ?, ?, ?, NULL, ?, 'video', ?, 'ready', ?)`,
    id, user.tenantId, courseId, chapterId, courseSessionId, sourceUrl, title, user.id);
    await auditBusiness(user, 'create_media_link', 'media_assets', id, { courseId, kind: 'video', sourceUrl });
  });
  return { mediaId: id, status: 'ready', sourceType: 'link' };
}

export async function completeMediaUpload(user, mediaId, payload = {}) {
  const media = await mediaRow(mediaId, user.tenantId);
  await assertTeacherCourse(user, media.course_id);
  if (!media.file_id) throw new HttpError(409, '外链视频无需完成上传', 'LINK_MEDIA_NO_UPLOAD');
  if (media.ingest_status === 'ready') return { mediaId, status: 'ready' };
  if (media.ingest_status === 'failed' || media.file_status !== 'pending') throw new HttpError(409, '上传意图已失效', 'UPLOAD_INTENT_CLOSED');
  if (media.upload_expires_at && new Date(media.upload_expires_at).getTime() < Date.now()) throw new HttpError(410, '上传授权已过期', 'UPLOAD_INTENT_EXPIRED');
  const claimedSize = payload.sizeBytes === undefined ? Number(media.file_size) : Number(payload.sizeBytes);
  if (!Number.isSafeInteger(claimedSize) || claimedSize !== Number(media.file_size)) throw new HttpError(409, '完成确认大小与上传申请不一致', 'UPLOAD_SIZE_MISMATCH');
  if (payload.checksumSha256 && String(payload.checksumSha256).toLowerCase() !== String(media.checksum_sha256 || '').toLowerCase()) throw new HttpError(409, '完成确认校验值与上传申请不一致', 'UPLOAD_CHECKSUM_MISMATCH');
  const head = await headObject(media.storage_key);
  if (head.unavailable) throw new HttpError(503, '对象存储暂时不可用', 'OBJECT_STORAGE_UNAVAILABLE');
  if (!head.exists) throw new HttpError(409, '尚未发现已上传文件', 'UPLOAD_NOT_COMPLETE');
  if (!Number.isSafeInteger(head.sizeBytes) || head.sizeBytes !== Number(media.file_size)) {
    await run(`UPDATE files SET status = 'quarantined', updated_at = ? WHERE id = ? AND tenant_id = ?`, now(), media.file_id, user.tenantId);
    await run(`UPDATE media_assets SET ingest_status = 'failed', updated_at = ? WHERE id = ? AND tenant_id = ?`, now(), media.id, user.tenantId);
    throw new HttpError(422, '上传文件大小与申请不一致，已隔离', 'UPLOAD_SIZE_MISMATCH');
  }
  if (media.checksum_sha256 && head.checksumSha256 !== Buffer.from(media.checksum_sha256, 'hex').toString('base64')) {
    await run(`UPDATE files SET status = 'quarantined', updated_at = ? WHERE id = ? AND tenant_id = ?`, now(), media.file_id, user.tenantId);
    await run(`UPDATE media_assets SET ingest_status = 'failed', updated_at = ? WHERE id = ? AND tenant_id = ?`, now(), media.id, user.tenantId);
    throw new HttpError(422, '上传文件 SHA-256 校验失败或对象存储未返回校验值，已隔离', 'UPLOAD_CHECKSUM_MISMATCH');
  }
  if (head.contentType && head.contentType.toLowerCase() !== media.file_mime.toLowerCase()) {
    await run(`UPDATE files SET status = 'quarantined', updated_at = ? WHERE id = ? AND tenant_id = ?`, now(), media.file_id, user.tenantId);
    await run(`UPDATE media_assets SET ingest_status = 'failed', updated_at = ? WHERE id = ? AND tenant_id = ?`, now(), media.id, user.tenantId);
    throw new HttpError(422, '上传内容类型与申请不一致，已隔离', 'UPLOAD_MIME_MISMATCH');
  }
  await transaction(async () => {
    await run(`UPDATE files SET size = ?, status = 'ready', updated_at = ? WHERE id = ? AND tenant_id = ?`, head.sizeBytes, now(), media.file_id, user.tenantId);
    await run(`UPDATE media_assets SET ingest_status = 'ready', updated_at = ? WHERE id = ? AND tenant_id = ?`, now(), media.id, user.tenantId);
    await auditBusiness(user, 'complete_upload', 'media_assets', media.id, { sizeBytes: head.sizeBytes });
  });
  return { mediaId, status: 'ready' };
}

export async function listCourseMedia(user, courseId, filters = {}) {
  await assertCourseAccess(user, courseId);
  const teacher = user.accountType === 'admin' || (await teacherCourseIds(user)).includes(courseId);
  const chapterId = filters.chapterId || null;
  const sessionId = filters.courseSessionId || null;
  const rows = teacher
    ? await all(`SELECT m.* FROM media_assets m WHERE m.tenant_id = ? AND m.course_id = ? AND m.ingest_status <> 'failed'
        AND (?::text IS NULL OR m.chapter_id = ?) AND (?::text IS NULL OR m.course_session_id = ?)
        ORDER BY m.created_at DESC, m.id DESC LIMIT 200`, user.tenantId, courseId, chapterId, chapterId, sessionId, sessionId)
    : await all(`SELECT DISTINCT m.* FROM media_assets m JOIN media_publications mp ON mp.media_id = m.id
        JOIN class_members cm ON cm.class_id = mp.class_id AND cm.user_id = ?
        WHERE m.tenant_id = ? AND m.course_id = ? AND m.ingest_status = 'ready' AND mp.unpublished_at IS NULL
          AND (mp.available_from IS NULL OR mp.available_from <= now()) AND (mp.available_until IS NULL OR mp.available_until > now())
          AND (?::text IS NULL OR m.chapter_id = ?) AND (?::text IS NULL OR m.course_session_id = ?)
        ORDER BY m.created_at DESC, m.id DESC LIMIT 200`, user.id, user.tenantId, courseId, chapterId, chapterId, sessionId, sessionId);
  const ids = rows.map((row) => row.id);
  const publications = ids.length ? await all(`SELECT * FROM media_publications WHERE tenant_id = ? AND media_id = ANY(?::text[])
    AND unpublished_at IS NULL ORDER BY media_id, class_id`, user.tenantId, ids) : [];
  const byMedia = new Map();
  for (const publication of publications) byMedia.set(publication.media_id, [...(byMedia.get(publication.media_id) || []), publication]);
  return { items: rows.map((row) => toMediaDto(row, byMedia.get(row.id) || [])) };
}

export async function publishMedia(user, mediaId, payload) {
  const media = await mediaRow(mediaId, user.tenantId);
  await assertTeacherCourse(user, media.course_id);
  if (media.ingest_status !== 'ready') throw new HttpError(409, '媒体尚未就绪', 'MEDIA_NOT_READY');
  const classIds = [...new Set((Array.isArray(payload.classIds) ? payload.classIds : []).map((id) => cleanText(id, 160, '班级 ID', { required: true })))];
  if (!classIds.length || classIds.length > 200) throw new HttpError(422, 'classIds 必须包含 1 到 200 个班级', 'VALIDATION_ERROR');
  const classes = await all(`SELECT id FROM classes WHERE tenant_id = ? AND course_id = ? AND id = ANY(?::text[])`, user.tenantId, media.course_id, classIds);
  if (classes.length !== classIds.length) throw new HttpError(422, '包含不属于该课程的班级', 'CLASS_SCOPE_MISMATCH');
  const availableFrom = payload.availableFrom ? parseDateTime(payload.availableFrom, 'availableFrom') : null;
  const availableUntil = payload.availableUntil ? parseDateTime(payload.availableUntil, 'availableUntil') : null;
  if (availableFrom && availableUntil && availableUntil <= availableFrom) throw new HttpError(422, 'availableUntil 必须晚于 availableFrom', 'INVALID_AVAILABILITY_WINDOW');
  await transaction(async () => {
    for (const classId of classIds) {
      await run(`INSERT INTO media_publications(id, tenant_id, media_id, class_id, available_from, available_until, published_by, course_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (media_id, class_id) WHERE unpublished_at IS NULL
        DO UPDATE SET available_from = excluded.available_from, available_until = excluded.available_until,
          published_by = excluded.published_by, published_at = now()`,
      newId(), user.tenantId, mediaId, classId, availableFrom, availableUntil, user.id, media.course_id);
    }
    await auditBusiness(user, 'publish', 'media_assets', mediaId, { classIds, availableFrom, availableUntil });
  });
  const rows = await all('SELECT * FROM media_publications WHERE tenant_id = ? AND media_id = ? AND unpublished_at IS NULL ORDER BY class_id', user.tenantId, mediaId);
  return toMediaDto(media, rows);
}

export async function unpublishMedia(user, mediaId) {
  const media = await mediaRow(mediaId, user.tenantId);
  await assertTeacherCourse(user, media.course_id);
  await transaction(async () => {
    const result = await run(`UPDATE media_publications SET unpublished_at = now()
      WHERE tenant_id = ? AND media_id = ? AND unpublished_at IS NULL`, user.tenantId, mediaId);
    if (!result.changes) throw new HttpError(409, '媒体当前没有已发布范围', 'MEDIA_NOT_PUBLISHED');
    await auditBusiness(user, 'unpublish', 'media_assets', mediaId, {});
  });
  return toMediaDto(media, []);
}

export async function playbackMedia(user, mediaId) {
  const media = await mediaRow(mediaId, user.tenantId);
  await assertCanReadMedia(user, media);
  if (media.ingest_status !== 'ready') throw new HttpError(409, '媒体尚未就绪', 'MEDIA_NOT_READY');
  const progress = await get('SELECT * FROM media_progress WHERE tenant_id = ? AND media_id = ? AND user_id = ?', user.tenantId, mediaId, user.id);
  if (media.source_url) {
    return {
      url: media.source_url,
      sourceType: 'link',
      expiresAt: null,
      resumePositionSeconds: progress?.position_seconds || 0,
      durationSeconds: progress?.duration_seconds || media.duration_seconds || null,
    };
  }
  if (media.file_status !== 'ready') throw new HttpError(409, '媒体尚未就绪', 'MEDIA_NOT_READY');
  const playbackUrl = createPlaybackUrl(media.storage_key);
  if (!playbackUrl) throw new HttpError(503, '对象存储未配置', 'MEDIA_STORAGE_NOT_CONFIGURED');
  return {
    url: playbackUrl,
    sourceType: 'upload',
    expiresAt: new Date(Date.now() + Math.min(900, Math.max(30, Number(config.objectStoragePlaybackTtlSeconds) || 300)) * 1000).toISOString(),
    resumePositionSeconds: progress?.position_seconds || 0,
    durationSeconds: progress?.duration_seconds || media.duration_seconds || null,
  };
}

export async function saveMediaProgress(user, mediaId, payload) {
  const media = await mediaRow(mediaId, user.tenantId);
  await assertCanReadMedia(user, media);
  if (media.ingest_status !== 'ready') throw new HttpError(409, '媒体尚未就绪', 'MEDIA_NOT_READY');
  const position = Number(payload.positionSeconds ?? 0);
  if (!Number.isSafeInteger(position) || position < 0 || position > 86400) throw new HttpError(400, 'positionSeconds 必须是 0 到 86400 之间的整数', 'VALIDATION_ERROR');
  const reportedDuration = positiveInteger(payload.durationSeconds, 'durationSeconds', { max: 86400, optional: true });
  const duration = media.duration_seconds || reportedDuration;
  if (!duration || position > duration) throw new HttpError(422, '播放位置或时长无效', 'INVALID_MEDIA_PROGRESS');
  let response;
  await transaction(async () => {
    await run(`INSERT INTO media_progress(tenant_id, media_id, user_id, duration_seconds)
      VALUES (?, ?, ?, ?) ON CONFLICT (media_id, user_id) DO NOTHING`, user.tenantId, mediaId, user.id, duration);
    const current = await get(`SELECT * FROM media_progress WHERE tenant_id = ? AND media_id = ? AND user_id = ? FOR UPDATE`, user.tenantId, mediaId, user.id);
    if (current.duration_seconds && Math.abs(current.duration_seconds - duration) > 2) throw new HttpError(409, '媒体时长与既有进度不一致', 'MEDIA_DURATION_MISMATCH');
    const elapsed = current.last_viewed_at ? Math.max(0, Math.floor((Date.now() - new Date(current.last_viewed_at).getTime()) / 1000)) : 0;
    const forward = position > current.position_seconds ? position - current.position_seconds : 0;
    const watchedDelta = Math.min(forward, elapsed + 3);
    const watched = Math.min(duration, (current.watched_seconds || 0) + watchedDelta);
    const status = watched >= Math.ceil(duration * 0.9) ? 'completed' : (watched > 0 || position > 0 ? 'in_progress' : 'not_started');
    await run(`UPDATE media_progress SET position_seconds = ?, max_position_seconds = GREATEST(max_position_seconds, ?),
      duration_seconds = ?, watched_seconds = ?, status = ?, last_viewed_at = now(), updated_at = now()
      WHERE tenant_id = ? AND media_id = ? AND user_id = ?`,
    position, position, duration, watched, status, user.tenantId, mediaId, user.id);
    response = await get(`SELECT status, position_seconds, duration_seconds, watched_seconds, last_viewed_at
      FROM media_progress WHERE tenant_id = ? AND media_id = ? AND user_id = ?`, user.tenantId, mediaId, user.id);
    await run(`INSERT INTO media_progress_events(id, tenant_id, media_id, user_id, position_seconds, max_position_seconds, duration_seconds, watched_seconds, status, recorded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, newId(), user.tenantId, mediaId, user.id, response.position_seconds, Math.max(Number(current.max_position_seconds || 0), position), response.duration_seconds, response.watched_seconds, response.status, response.last_viewed_at);
    await auditBusiness(user, 'update_progress', 'media_progress', `${mediaId}:${user.id}`, { status });
  });
  return {
    mediaId, status: response.status, positionSeconds: response.position_seconds,
    durationSeconds: response.duration_seconds, watchedSeconds: response.watched_seconds,
    lastViewedAt: isoTime(response.last_viewed_at),
  };
}

export async function listMediaProgress(user, mediaId, classId) {
  const media = await mediaRow(mediaId, user.tenantId);
  await assertTeacherCourse(user, media.course_id);
  if (!classId) throw new HttpError(400, 'classId 为必填项', 'CLASS_REQUIRED');
  const cls = await get('SELECT id FROM classes WHERE id = ? AND tenant_id = ? AND course_id = ?', classId, user.tenantId, media.course_id);
  if (!cls) throw new HttpError(404, '班级不属于该课程', 'CLASS_NOT_FOUND');
  const rows = await all(`SELECT u.id AS student_id, u.name AS student_name,
      COALESCE(mp.status, 'not_started') AS status, COALESCE(mp.position_seconds, 0) AS position_seconds,
      COALESCE(mp.duration_seconds, m.duration_seconds) AS duration_seconds, mp.watched_seconds,
      mp.last_viewed_at
    FROM class_members cm JOIN users u ON u.id = cm.user_id AND u.tenant_id = ?
    JOIN media_assets m ON m.id = ? AND m.tenant_id = cm.tenant_id
    LEFT JOIN media_progress mp ON mp.media_id = m.id AND mp.user_id = u.id AND mp.tenant_id = u.tenant_id
    WHERE cm.class_id = ? ORDER BY cm.student_no, u.id LIMIT 500`, user.tenantId, mediaId, classId);
  return { items: rows.map((row) => ({
    studentId: row.student_id, studentName: row.student_name, status: row.status,
    positionSeconds: row.position_seconds, durationSeconds: row.duration_seconds,
    watchedSeconds: row.watched_seconds || 0, lastViewedAt: isoTime(row.last_viewed_at),
  })) };
}
