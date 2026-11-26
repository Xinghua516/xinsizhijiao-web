import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { config } from '../config.mjs';
import { all, get, newId, now, run, transaction } from '../db.mjs';
import { HttpError } from '../auth.mjs';
import { accessibleCourseIds, teacherCourseIds } from './authorization.mjs';
import { assertStorageQuota } from './storage-quota.mjs';
import {
  createPlaybackUrl, createUploadUrl, deleteObject, headObject, localStorageMetadataPath, localStorageObjectMetadata, localStoragePath,
  objectStorageBackend, objectStorageReady, promoteObject, putObject,
} from './object-storage.mjs';

const extensions = {
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'text/csv': '.csv',
  'application/json': '.json',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
};
const uploadTtl = () => Math.min(900, Math.max(60, Number(config.objectStorageUploadTtlSeconds) || 600));
const normalizeMime = (value) => String(value || '').split(';', 1)[0].trim().toLowerCase();
const normalizeChecksum = (value) => {
  const checksum = String(value || '').trim();
  if (/^[a-f0-9]{64}$/i.test(checksum)) return checksum.toLowerCase();
  if (checksum && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(checksum)) {
    const decoded = Buffer.from(checksum, 'base64');
    if (decoded.length === 32) return decoded.toString('hex');
  }
  return '';
};
const isObjectStoredFile = (row) => row.storage_backend === 's3' || Boolean(row.upload_expires_at) || String(row.storage_key || '').startsWith('media/');

function requireTenantSegment(tenantId) {
  if (typeof tenantId !== 'string' || !/^[a-zA-Z0-9_-]{1,180}$/.test(tenantId)) throw new HttpError(400, '租户标识无效');
}

function assertNoSymlinkComponents(root, target) {
  let rootStat;
  try { rootStat = fs.lstatSync(root); }
  catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new HttpError(400, '文件路径无效');
  let current = root;
  for (const segment of path.relative(root, target).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink() || (current !== target && !stat.isDirectory())) throw new HttpError(400, '文件路径无效');
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

function legacyFilePath(row) {
  const root = path.resolve(config.uploadDir);
  if (typeof row.storage_key !== 'string' || !row.storage_key || row.storage_key.includes('\0') || path.isAbsolute(row.storage_key) || path.win32.isAbsolute(row.storage_key)) {
    throw new HttpError(400, '文件路径无效');
  }
  const target = path.resolve(root, ...row.storage_key.replaceAll('\\', '/').split('/'));
  if (!target.startsWith(root + path.sep)) throw new HttpError(400, '文件路径无效');
  assertNoSymlinkComponents(root, target);
  return target;
}

function storedLocalPath(row) {
  if (row.storage_backend === 's3') throw new HttpError(409, '对象存储文件不能使用本地路径', 'OBJECT_STORAGE_FILE');
  try {
    return isObjectStoredFile(row) ? localStoragePath(row.storage_key) : legacyFilePath(row);
  } catch {
    throw new HttpError(400, '文件路径无效');
  }
}

async function quarantineUpload(user, row, reason) {
  const result = await run(`UPDATE files SET status = 'quarantined', updated_at = ? WHERE id = ? AND tenant_id = ? AND status = 'pending'`,
    now(), row.id, row.tenant_id);
  if (result.changes) {
    await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
      VALUES (?, ?, ?, 'quarantine_upload', 'files', ?, ?)`, newId(), user.tenantId, user.id, row.id, JSON.stringify({ reason }));
  }
}

async function entityCourseId(user, entityType, entityId) {
  if (!entityType || !entityId) return null;
  if (entityType === 'knowledge_note') return (await get('SELECT course_id FROM knowledge_notes WHERE id = ? AND tenant_id = ?', entityId, user.tenantId))?.course_id || null;
  if (entityType === 'submission') return (await get(`SELECT a.course_id FROM submissions sub JOIN assignments a ON a.id = sub.assignment_id
    WHERE sub.id = ? AND a.tenant_id = ?`, entityId, user.tenantId))?.course_id || null;
  if (entityType === 'assignment') return (await get('SELECT course_id FROM assignments WHERE id = ? AND tenant_id = ?', entityId, user.tenantId))?.course_id || null;
  if (entityType === 'material') return (await get('SELECT course_id FROM materials WHERE id = ? AND tenant_id = ?', entityId, user.tenantId))?.course_id || null;
  if (entityType === 'course') return (await get('SELECT id FROM courses WHERE id = ? AND tenant_id = ?', entityId, user.tenantId))?.id || null;
  return undefined;
}

async function canAccessAssignment(user, assignmentId) {
  const assignment = await get(`SELECT a.*, s.class_id AS session_class_id FROM assignments a
    LEFT JOIN course_sessions s ON s.id = a.course_session_id AND s.tenant_id = a.tenant_id AND s.course_id = a.course_id
    WHERE a.id = ? AND a.tenant_id = ?`, assignmentId, user.tenantId);
  if (!assignment || !(await accessibleCourseIds(user)).includes(assignment.course_id)) return false;
  if (user.accountType !== 'student') return true;
  if (assignment.status !== 'published') return false;
  const classId = assignment.class_id || assignment.session_class_id;
  if (!classId) return true;
  return Boolean(await get('SELECT 1 FROM class_members WHERE tenant_id = ? AND class_id = ? AND user_id = ?',
    user.tenantId, classId, user.id));
}

function storageKeyBelongsToTenant(row, tenantId) {
  const key = String(row?.storage_key || '');
  return key.startsWith(`${tenantId}/`) || key.startsWith(`media/${tenantId}/`)
    || key.startsWith(`staging/${tenantId}/`) || key.startsWith(`media/staging/${tenantId}/`);
}

async function canRead(user, row) {
  if (!storageKeyBelongsToTenant(row, user.tenantId)) return false;
  if (row.owner_id === user.id || user.accountType === 'admin') return true;
  if (row.entity_type === 'assignment') return canAccessAssignment(user, row.entity_id);
  if (row.entity_type === 'submission') {
    const courseId = await entityCourseId(user, row.entity_type, row.entity_id);
    return Boolean(courseId && (await teacherCourseIds(user)).includes(courseId));
  }
  const courseReadableTypes = new Set(['knowledge_note', 'material', 'course']);
  if (!courseReadableTypes.has(row.entity_type)) return false;
  const courseId = await entityCourseId(user, row.entity_type, row.entity_id);
  return Boolean(courseId && (await accessibleCourseIds(user)).includes(courseId));
}
async function assertEntityAccess(user, entityType, entityId) {
  if (!entityType && !entityId) return;
  if (!entityType || !entityId) throw new HttpError(400, '附件关联对象不完整');
  const courseId = await entityCourseId(user, entityType, entityId);
  if (courseId === undefined) throw new HttpError(400, '不支持的附件关联类型');
  if (!courseId || !(await accessibleCourseIds(user)).includes(courseId)) throw new HttpError(403, '无权访问附件所属对象');
  if (entityType === 'assignment' && !(await canAccessAssignment(user, entityId))) throw new HttpError(403, '无权访问该作业', 'FORBIDDEN');
  if (entityType === 'submission') {
    const row = await get('SELECT user_id FROM submissions WHERE id = ?', entityId);
    if (row?.user_id !== user.id && !(await teacherCourseIds(user)).includes(courseId)) throw new HttpError(403, '无权上传该报告附件');
  }
}

export async function createFileUploadIntent(user, payload = {}) {
  requireTenantSegment(user?.tenantId);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new HttpError(400, '请求内容格式无效', 'VALIDATION_ERROR');
  if (!objectStorageReady()) throw new HttpError(503, '文件对象存储未配置', 'FILE_STORAGE_NOT_CONFIGURED');
  const name = String(payload.fileName ?? payload.name ?? 'attachment').replace(/\\/g, '/').split('/').pop().replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 180) || 'attachment';
  const mime = normalizeMime(payload.mimeType ?? payload.mime ?? 'application/octet-stream');
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(mime)) throw new HttpError(400, 'MIME 类型无效', 'INVALID_FILE_MIME');
  const size = Number(payload.sizeBytes ?? payload.size);
  if (!Number.isSafeInteger(size) || size < 1 || size > config.mediaMaxBytes) throw new HttpError(413, `文件大小须在 ${config.mediaMaxBytes} 字节以内`, 'FILE_TOO_LARGE');
  const checksumText = String(payload.checksumSha256 || '').trim();
  const checksumSha256 = normalizeChecksum(checksumText);
  if (checksumText && !checksumSha256) throw new HttpError(400, 'checksumSha256 必须是 64 位 SHA-256 十六进制', 'INVALID_CHECKSUM');
  await assertEntityAccess(user, String(payload.entityType || ''), String(payload.entityId || ''));

  const backend = objectStorageBackend();
  if (!backend) throw new HttpError(503, '文件对象存储未配置', 'FILE_STORAGE_NOT_CONFIGURED');
  const fileId = newId();
  const date = new Date();
  const extension = path.extname(name).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10) || extensions[mime] || '.bin';
  const storageKey = `${backend === 'local' ? 'media/' : ''}staging/${user.tenantId}/${date.getUTCFullYear()}/${String(date.getUTCMonth() + 1).padStart(2, '0')}/${fileId}${extension}`;
  const uploadUrl = createUploadUrl(storageKey, mime, checksumSha256);
  if (!uploadUrl) throw new HttpError(503, '文件上传签名配置不可用', 'FILE_STORAGE_NOT_CONFIGURED');
  const expiresAt = new Date(Date.now() + uploadTtl() * 1000).toISOString();
  const createdAt = now();
  await transaction(async () => {
    await get('SELECT pg_advisory_xact_lock(hashtext(?))', `storage-quota:${user.tenantId}`);
    await assertStorageQuota(user.tenantId, size);
    await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key, entity_type, entity_id,
        storage_backend, status, checksum_sha256, upload_expires_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`, fileId, user.tenantId, user.id, name, mime, size, storageKey,
      String(payload.entityType || ''), String(payload.entityId || ''), backend, checksumSha256, expiresAt, createdAt);
    await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
      VALUES (?, ?, ?, 'create_upload_intent', 'files', ?, ?)`, newId(), user.tenantId, user.id, fileId,
      JSON.stringify({ name, mime, size, entityType: payload.entityType || '', entityId: payload.entityId || '', storageBackend: backend }));
  });
  return {
    fileId,
    status: 'pending',
    storageBackend: backend,
    upload: {
      method: 'PUT',
      url: uploadUrl,
      headers: { 'Content-Type': mime, ...(checksumSha256 ? { 'x-amz-checksum-sha256': Buffer.from(checksumSha256, 'hex').toString('base64') } : {}) },
      expiresAt,
    },
    maxBytes: config.mediaMaxBytes,
  };
}

export async function completeFileUpload(user, fileId, payload = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new HttpError(400, '请求内容格式无效', 'VALIDATION_ERROR');
  const row = await getFile(user, fileId);
  if (row.owner_id !== user.id && user.accountType !== 'admin') throw new HttpError(403, '只能完成本人上传的文件');
  if (row.status === 'ready') return row;
  if (row.status !== 'pending') throw new HttpError(409, '上传意图已失效', 'UPLOAD_INTENT_CLOSED');
  if (row.upload_expires_at && new Date(row.upload_expires_at).getTime() < Date.now()) throw new HttpError(410, '上传授权已过期', 'UPLOAD_INTENT_EXPIRED');
  const claimedSize = Number(payload.sizeBytes ?? payload.size ?? row.size);
  if (!Number.isSafeInteger(claimedSize) || claimedSize !== Number(row.size)) throw new HttpError(409, '完成确认大小与上传申请不一致', 'UPLOAD_SIZE_MISMATCH');
  const suppliedChecksumText = String(payload.checksumSha256 || '').trim();
  const suppliedChecksum = normalizeChecksum(suppliedChecksumText);
  if (suppliedChecksumText && !suppliedChecksum) throw new HttpError(400, 'checksumSha256 必须是 64 位 SHA-256 十六进制', 'INVALID_CHECKSUM');
  if (row.checksum_sha256 && suppliedChecksum && suppliedChecksum !== row.checksum_sha256) throw new HttpError(409, '完成确认校验值与上传申请不一致', 'UPLOAD_CHECKSUM_MISMATCH');
  const expectedChecksum = row.checksum_sha256 || suppliedChecksum;

  const head = await headObject(row.storage_key, row.storage_backend);
  if (!head.configured || head.unavailable) throw new HttpError(503, '文件对象存储暂时不可用', 'OBJECT_STORAGE_UNAVAILABLE');
  if (!head.exists) throw new HttpError(409, '尚未发现已上传文件', 'UPLOAD_NOT_COMPLETE');
  if (!Number.isSafeInteger(head.sizeBytes) || head.sizeBytes !== Number(row.size) || head.sizeBytes > config.mediaMaxBytes) {
    await quarantineUpload(user, row, 'size_mismatch');
    throw new HttpError(422, '上传文件大小与申请不一致，已隔离', 'UPLOAD_SIZE_MISMATCH');
  }
  const actualChecksum = normalizeChecksum(head.checksumSha256Hex || head.checksumSha256);
  if (!actualChecksum) throw new HttpError(503, '对象存储未返回有效 SHA-256 校验值', 'OBJECT_STORAGE_UNAVAILABLE');
  if (expectedChecksum && actualChecksum !== expectedChecksum) {
    await quarantineUpload(user, row, 'checksum_mismatch');
    throw new HttpError(422, '上传文件 SHA-256 校验失败，已隔离', 'UPLOAD_CHECKSUM_MISMATCH');
  }
  if (normalizeMime(head.contentType) !== normalizeMime(row.mime)) {
    await quarantineUpload(user, row, 'mime_mismatch');
    throw new HttpError(422, '上传内容类型与申请不一致，已隔离', 'UPLOAD_MIME_MISMATCH');
  }
  const stagingPrefix = row.storage_backend === 'local' ? 'media/staging/' : 'staging/';
  const finalPrefix = row.storage_backend === 'local' ? 'media/' : '';
  if (!String(row.storage_key).startsWith(stagingPrefix)) throw new HttpError(409, '上传意图已失效', 'UPLOAD_INTENT_CLOSED');
  const finalKey = finalPrefix + String(row.storage_key).slice(stagingPrefix.length);
  let promoted = false;
  try {
    await promoteObject(row.storage_key, finalKey, row.mime, actualChecksum);
    promoted = true;
    await transaction(async () => {
    const result = await run(`UPDATE files SET storage_key = ?, size = ?, checksum_sha256 = ?, status = 'ready', upload_expires_at = NULL, updated_at = ?
      WHERE id = ? AND tenant_id = ? AND status = 'pending'`, finalKey, head.sizeBytes, actualChecksum, now(), row.id, row.tenant_id);
    if (!result.changes) throw new HttpError(409, '上传意图已失效', 'UPLOAD_INTENT_CLOSED');
    await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
      VALUES (?, ?, ?, 'complete_upload', 'files', ?, ?)`, newId(), row.tenant_id, user.id, row.id, JSON.stringify({ sizeBytes: head.sizeBytes, checksumSha256: actualChecksum }));
    });
  } catch (error) {
    if (promoted) await deleteObject(finalKey, row.storage_backend).catch(() => {});
    throw error;
  }
  await deleteObject(row.storage_key, row.storage_backend).catch(() => {});
  return await get('SELECT * FROM files WHERE id = ? AND tenant_id = ?', fileId, user.tenantId);
}

export async function createFile(user, payload) {
  requireTenantSegment(user?.tenantId);
  const backend = objectStorageBackend();
  if (!backend || !objectStorageReady()) throw new HttpError(503, '文件对象存储未配置', 'FILE_STORAGE_NOT_CONFIGURED');
  const name = String(payload.name || 'attachment').trim().slice(0, 180) || 'attachment';
  const mime = String(payload.mime || 'application/octet-stream').trim().toLowerCase();
  const extension = extensions[mime] || path.extname(name).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10) || '.bin';
  const base64 = String(payload.dataBase64 || '');
  if (!base64) throw new HttpError(400, '文件内容不能为空');
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
    throw new HttpError(400, '文件内容必须是标准 Base64', 'INVALID_FILE_ENCODING');
  }
  if (base64.length > Math.ceil((8 * 1024 * 1024) / 3) * 4) throw new HttpError(413, '文件大小须在 8MB 以内');
  await assertEntityAccess(user, String(payload.entityType || ''), String(payload.entityId || ''));
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length || buffer.length > 8 * 1024 * 1024) throw new HttpError(413, '文件大小须在 8MB 以内');
  const id = newId();
  const date = new Date();
  const storageKey = `${backend === 'local' ? 'media/' : ''}${user.tenantId}/${date.getUTCFullYear()}/${String(date.getUTCMonth() + 1).padStart(2, '0')}/${id}${extension}`;
  const checksumSha256 = createHash('sha256').update(buffer).digest('hex');
  const cleanupObject = async () => {
    try {
      if (!await deleteObject(storageKey, backend)) console.error('上传失败后未能确认清理对象存储文件：', storageKey);
    } catch (error) {
      console.error('上传失败后清理对象存储文件失败：', error.message);
    }
  };

  try {
    await putObject(storageKey, buffer, mime, checksumSha256);
  } catch (error) {
    await cleanupObject();
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, '文件对象存储写入失败', 'OBJECT_STORAGE_UNAVAILABLE');
  }

  try {
    const createdAt = now();
    // Existing local-source readers use this marker to distinguish media/ objects from legacy UPLOAD_DIR files.
    const uploadExpiresAt = backend === 'local' ? createdAt : null;
    await transaction(async () => {
      await get('SELECT pg_advisory_xact_lock(hashtext(?))', `storage-quota:${user.tenantId}`);
      await assertStorageQuota(user.tenantId, buffer.length);
      await run(`INSERT INTO files(id, tenant_id, owner_id, name, mime, size, storage_key, entity_type, entity_id,
          storage_backend, status, checksum_sha256, upload_expires_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?)`, id, user.tenantId, user.id, name, mime, buffer.length, storageKey,
        String(payload.entityType || ''), String(payload.entityId || ''), backend, checksumSha256, uploadExpiresAt, createdAt);
      await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
        VALUES (?, ?, ?, 'upload', 'files', ?, ?)`, newId(), user.tenantId, user.id, id,
        JSON.stringify({ name, mime, size: buffer.length, entityType: payload.entityType || '', entityId: payload.entityId || '', storageBackend: backend, checksumSha256 }));
    });
  } catch (error) {
    await cleanupObject();
    throw error;
  }
  return await get('SELECT * FROM files WHERE id = ? AND tenant_id = ?', id, user.tenantId);
}
export async function listFiles(user, entityType, entityId) {
  const rows = await all(`SELECT * FROM files WHERE tenant_id = ? AND entity_type = ? AND entity_id = ? ORDER BY created_at DESC`,
    user.tenantId, String(entityType || ''), String(entityId || ''));
  if (user.accountType === 'admin') return rows;
  const nonOwnerRows = rows.filter((row) => row.owner_id !== user.id);
  if (!nonOwnerRows.length) return rows;

  const fileIds = nonOwnerRows.map((row) => row.id);
  const [entityRows, accessibleIds] = await Promise.all([
    all(`SELECT f.id AS file_id,
        CASE f.entity_type
          WHEN 'knowledge_note' THEN kn.course_id
          WHEN 'submission' THEN sub_assignment.course_id
          WHEN 'assignment' THEN a.course_id
          WHEN 'material' THEN m.course_id
          WHEN 'course' THEN c.id
          ELSE NULL
        END AS course_id
      FROM files f
      LEFT JOIN knowledge_notes kn ON f.entity_type = 'knowledge_note' AND kn.id = f.entity_id AND kn.tenant_id = f.tenant_id
      LEFT JOIN submissions sub ON f.entity_type = 'submission' AND sub.id = f.entity_id
      LEFT JOIN assignments sub_assignment ON sub_assignment.id = sub.assignment_id AND sub_assignment.tenant_id = f.tenant_id
      LEFT JOIN assignments a ON f.entity_type = 'assignment' AND a.id = f.entity_id AND a.tenant_id = f.tenant_id
      LEFT JOIN materials m ON f.entity_type = 'material' AND m.id = f.entity_id AND m.tenant_id = f.tenant_id
      LEFT JOIN courses c ON f.entity_type = 'course' AND c.id = f.entity_id AND c.tenant_id = f.tenant_id
      WHERE f.tenant_id = ? AND f.id = ANY(?::text[])
    `, user.tenantId, fileIds),
    accessibleCourseIds(user),
  ]);
  const courseByFileId = new Map(entityRows.map((row) => [row.file_id, row.course_id]));
  const accessible = new Set(accessibleIds);
  const assignmentIds = nonOwnerRows.filter((row) => row.entity_type === 'assignment').map((row) => row.entity_id);
  const readableAssignments = new Set((await Promise.all(assignmentIds.map(async (id) => await canAccessAssignment(user, id) ? id : null))).filter(Boolean));
  const courseReadableTypes = new Set(['knowledge_note', 'material', 'course']);
  return rows.filter((row) => {
    if (row.owner_id === user.id) return true;
    if (row.entity_type === 'assignment') return readableAssignments.has(row.entity_id);
    const courseId = courseByFileId.get(row.id);
    if (row.entity_type === 'submission') return user.accountType === 'teacher' && Boolean(courseId && accessible.has(courseId));
    if (courseId && courseReadableTypes.has(row.entity_type) && accessible.has(courseId)) return true;
    return false;
  });
}

export async function getFile(user, id) {
  const row = await get('SELECT * FROM files WHERE id = ? AND tenant_id = ?', id, user.tenantId);
  if (!row || !await canRead(user, row)) throw new HttpError(404, '文件不存在', 'FILE_NOT_FOUND');
  return row;
}

export async function readFileBuffer(user, id, maxBytes = 8 * 1024 * 1024) {
  const row = await getFile(user, id);
  if (row.status !== 'ready') throw new HttpError(409, '文件尚未就绪', 'FILE_NOT_READY');
  let buffer;
  if (row.storage_backend === 's3') {
    const url = createPlaybackUrl(row.storage_key, 's3');
    if (!url) throw new HttpError(503, '文件对象存储未配置', 'FILE_STORAGE_NOT_CONFIGURED');
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
    if (!response.ok || !response.body) throw new HttpError(502, '文件对象读取失败', 'OBJECT_STORAGE_UNAVAILABLE');
    const chunks = [];
    let size = 0;
    for await (const chunk of Readable.fromWeb(response.body)) {
      size += chunk.length;
      if (size > maxBytes) throw new HttpError(413, '文件大小超过读取上限', 'FILE_TOO_LARGE');
      chunks.push(chunk);
    }
    buffer = Buffer.concat(chunks);
  } else {
    const target = storedLocalPath(row);
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new HttpError(400, '文件路径无效');
    if (stat.size > maxBytes) throw new HttpError(413, '文件大小超过读取上限', 'FILE_TOO_LARGE');
    buffer = fs.readFileSync(target);
  }
  await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
    VALUES (?, ?, ?, 'download', 'files', ?, ?)`, newId(), user.tenantId, user.id, row.id,
    JSON.stringify({ sizeBytes: buffer.length, storageBackend: row.storage_backend || 'legacy-local' }));
  return { file: row, buffer };
}

export async function getFileDownload(user, id) {
  const row = await getFile(user, id);
  if (row.status !== 'ready') throw new HttpError(409, '文件尚未就绪', 'FILE_NOT_READY');
  await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
    VALUES (?, ?, ?, 'download', 'files', ?, ?)`, newId(), user.tenantId, user.id, row.id,
    JSON.stringify({ storageBackend: row.storage_backend || 'legacy-local' }));
  if (isObjectStoredFile(row)) {
    let metadata = {};
    if (row.storage_backend === 'local') {
      try { metadata = localStorageObjectMetadata(row.storage_key); }
      catch { throw new HttpError(400, '文件路径无效'); }
      if (!metadata.exists) throw new HttpError(404, '文件内容不存在');
    }
    const url = createPlaybackUrl(row.storage_key, row.storage_backend);
    if (!url) throw new HttpError(503, '文件对象存储未配置', 'FILE_STORAGE_NOT_CONFIGURED');
    return {
      file: row,
      backend: row.storage_backend,
      url,
      expiresAt: new Date(Date.now() + Math.min(900, Math.max(30, Number(config.objectStoragePlaybackTtlSeconds) || 300)) * 1000).toISOString(),
      sizeBytes: metadata.sizeBytes ?? Number(row.size),
      mime: metadata.contentType || row.mime || 'application/octet-stream',
      checksumSha256: row.checksum_sha256 || metadata.checksumSha256Hex || '',
      acceptRanges: 'bytes',
    };
  }
  return { file: row, backend: 'local', path: filePath(row) };
}

export async function deleteFile(user, id) {
  const row = await getFile(user, id);
  if (row.owner_id !== user.id && user.accountType !== 'admin') throw new HttpError(403, '只能删除本人上传的文件');
  const quarantined = [];
  if (row.storage_backend !== 's3') {
    const targets = [storedLocalPath(row)];
    if (isObjectStoredFile(row)) targets.push(localStorageMetadataPath(row.storage_key));
    for (const target of targets) {
      let stat;
      try { stat = fs.lstatSync(target); }
      catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      if (stat.isSymbolicLink() || !stat.isFile()) throw new HttpError(400, '文件路径无效');
      const quarantine = path.join(path.dirname(target), `.${path.basename(target)}.delete-${newId()}`);
      fs.renameSync(target, quarantine);
      quarantined.push({ target, quarantine });
    }
  }
  try {
    await transaction(async () => {
      const referenced = await get(`SELECT EXISTS (
          SELECT 1 FROM submissions s JOIN assignments a ON a.id = s.assignment_id AND a.tenant_id = ? WHERE s.file_id = ?
          UNION ALL SELECT 1 FROM media_assets WHERE tenant_id = ? AND file_id = ?
          UNION ALL SELECT 1 FROM exam_score_import_batches WHERE tenant_id = ? AND file_id = ?
          UNION ALL SELECT 1 FROM remedial_completion_files WHERE tenant_id = ? AND file_id = ?
          UNION ALL SELECT 1 FROM fieldwork_submission_files WHERE tenant_id = ? AND file_id = ?
        ) AS referenced`, row.tenant_id, id, row.tenant_id, id, row.tenant_id, id, row.tenant_id, id, row.tenant_id, id);
      if (referenced.referenced) throw new HttpError(409, '文件已被业务记录引用，不能删除', 'FILE_IN_USE');
      const deleted = await run('DELETE FROM files WHERE id = ? AND tenant_id = ?', id, row.tenant_id);
      if (!deleted.changes) throw new HttpError(404, '文件不存在');
      await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
        VALUES (?, ?, ?, 'delete', 'files', ?, '{}')`, newId(), user.tenantId, user.id, id);
    });
  } catch (error) {
    for (const { target, quarantine } of quarantined.reverse()) {
      if (fs.existsSync(quarantine)) fs.renameSync(quarantine, target);
    }
    throw error;
  }
  for (const { quarantine } of quarantined) {
    try { fs.rmSync(quarantine, { force: true }); }
    catch (error) { console.error('已删除文件数据库记录，但清理隔离文件失败：', error.message); }
  }
  if (row.storage_backend === 's3') {
    try { await deleteObject(row.storage_key, 's3'); }
    catch (error) { console.error('已删除文件数据库记录，但清理对象存储文件失败：', error.message); }
  }
  return { ok: true };
}
export function filePath(row) {
  const target = storedLocalPath(row);
  if (!fs.existsSync(target)) throw new HttpError(404, '文件内容不存在');
  if (fs.lstatSync(target).isSymbolicLink() || !fs.statSync(target).isFile()) throw new HttpError(404, '文件内容不存在');
  return target;
}

export async function updateNotificationPreferences(user, preferences) {
  const clean = {
    enabled: preferences.enabled !== false,
    courseReminders: preferences.courseReminders !== false,
    practice: preferences.practice !== false,
  };
  await run('UPDATE users SET notification_preferences_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(clean), now(), user.id);
  return clean;
}

export async function notificationPreferences(user) {
  const row = await get('SELECT notification_preferences_json FROM users WHERE id = ?', user.id);
  try { return { enabled: true, courseReminders: true, practice: true, ...JSON.parse(row?.notification_preferences_json || '{}') }; }
  catch { return { enabled: true, courseReminders: true, practice: true }; }
}
