import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.mjs';
import { db, get, newId, now, run } from '../db.mjs';
import { HttpError } from '../auth.mjs';
import { assertRole } from './authorization.mjs';
import {
  clearPublicKnowledgeCache, publicKnowledgeLibrary, publicKnowledgeResourcePath,
  publishedKnowledgeResource, validateKnowledgeResourceSource,
} from './kb-files.mjs';
import { createPlaybackUrl, localStoragePath } from './object-storage.mjs';

const publicTypes = new Set(['courseware', 'textbook', 'syllabus']);
const managedStatuses = new Set(['draft', 'withdrawn', 'published', 'archived']);
const mimeExtensions = {
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'text/csv': '.csv',
  'application/json': '.json',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
};
const extensionMimes = new Map(Object.entries(mimeExtensions).map(([mime, extension]) => [extension, mime]));
const normalizeMime = (value) => String(value || '').split(';', 1)[0].trim().toLowerCase();
const validMime = (value) => /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(value);
const validChecksum = (value) => /^[0-9a-f]{64}$/.test(String(value || ''));

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT' && fallback) return fallback;
    throw new HttpError(503, '知识目录或索引不可用：' + error.message, 'KNOWLEDGE_INDEX_UNAVAILABLE');
  }
}

function emptyCatalog() {
  return {
    schemaVersion: 1, generation: '', generatedAt: new Date().toISOString(),
    visibility: 'authenticated_all_users',
    policy: { publishedSourceTypes: [...publicTypes], excludedSourceTypes: ['question', 'teaching_reference'] },
    counts: { documents: 0, passages: 0 }, documents: [],
  };
}

function emptyIndex() {
  return { schemaVersion: 1, generation: '', meta: { chapters: 0, slides: 0, documents: 0, passages: 0, scope: 'published_official_resources' }, chapters: [], passages: [] };
}

function stageFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${newId()}.tmp`;
  const handle = fs.openSync(temporary, 'wx');
  try {
    fs.writeFileSync(handle, JSON.stringify(value) + '\n');
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
  return temporary;
}

/** Stage both files, atomically replace each, and retain rollback copies until audit succeeds. */
function writeCatalog(catalog, index) {
  refreshCounts(catalog, index);
  const files = [config.knowledgeSearchIndexPath, config.knowledgeCatalogPath];
  const values = [index, catalog];
  const temporary = [];
  const backups = [];
  const replacedFiles = [];
  try {
    for (let position = 0; position < files.length; position += 1) {
      temporary.push(stageFile(files[position], values[position]));
      backups.push(fs.existsSync(files[position]) ? `${files[position]}.${process.pid}.${newId()}.bak` : '');
      if (backups[position]) fs.copyFileSync(files[position], backups[position]);
    }
    for (let position = 0; position < files.length; position += 1) {
      fs.renameSync(temporary[position], files[position]);
      replacedFiles.push(position);
    }
  } catch (error) {
    for (const position of replacedFiles) {
      if (backups[position]) fs.copyFileSync(backups[position], files[position]);
      else fs.rmSync(files[position], { force: true });
    }
    for (const file of [...temporary, ...backups]) if (file) fs.rmSync(file, { force: true });
    clearPublicKnowledgeCache();
    throw error;
  }
  clearPublicKnowledgeCache();
  return {
    rollback() {
      for (let position = 0; position < files.length; position += 1) {
        if (backups[position]) fs.copyFileSync(backups[position], files[position]);
        else fs.rmSync(files[position], { force: true });
      }
      for (const file of [...temporary, ...backups]) if (file) fs.rmSync(file, { force: true });
      clearPublicKnowledgeCache();
    },
    finish() {
      for (const file of [...temporary, ...backups]) if (file) fs.rmSync(file, { force: true });
    },
  };
}

function generationFor(catalog, index) {
  return createHash('sha256').update(JSON.stringify({
    documents: catalog.documents.map((document) => [document.id, document.checksumSha256, document.status]).sort(),
    passages: index.passages.map((passage) => [passage.id, passage.documentId]).sort(),
  })).digest('hex');
}

function refreshCounts(catalog, index) {
  const publishedIds = new Set(catalog.documents.filter((document) => (document.status ?? 'published') === 'published').map((document) => document.id));
  const publishedPassages = index.passages.filter((passage) => publishedIds.has(passage.documentId));
  const publicChapterCodes = new Set(publishedPassages.map((passage) => passage.code).filter(Boolean));
  const chapters = (index.chapters || []).filter((chapter) => chapter && publicChapterCodes.has(chapter.code));
  catalog.generation = generationFor(catalog, index);
  catalog.generatedAt = new Date().toISOString();
  // Preserve the existing catalog contract: counts describe public resources.
  catalog.counts = { documents: publishedIds.size, passages: publishedPassages.length };
  index.generation = catalog.generation;
  index.meta = {
    ...(index.meta || {}),
    chapters: chapters.length,
    slides: chapters.reduce((sum, chapter) => sum + (Number(chapter.slideCount) || 0), 0),
    documents: publishedIds.size,
    passages: publishedPassages.length,
    scope: 'published_official_resources',
  };
}

async function withPublishLock(callback) {
  const client = await db.connect();
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', ['xinsizhijiao-knowledge-publish-v1']);
    return await callback();
  } finally {
    await client.query('SELECT pg_advisory_unlock(hashtext($1))', ['xinsizhijiao-knowledge-publish-v1']).catch(() => {});
    client.release();
  }
}

function requireAdmin(user) {
  assertRole(user, ['admin']);
}

function requireTenantSegment(tenantId) {
  if (typeof tenantId !== 'string' || !/^[a-zA-Z0-9_-]{1,180}$/.test(tenantId)) {
    throw new HttpError(400, '租户标识无效', 'KNOWLEDGE_PATH_INVALID');
  }
}

function assertDirectoryChain(root, target) {
  let stat;
  try { stat = fs.lstatSync(root); }
  catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new HttpError(400, '知识资源根目录无效', 'KNOWLEDGE_PATH_INVALID');
  let current = root;
  for (const segment of path.relative(root, target).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      const item = fs.lstatSync(current);
      if (item.isSymbolicLink() || (current !== target && !item.isDirectory())) {
        throw new HttpError(400, '知识资源路径不能包含符号链接', 'KNOWLEDGE_PATH_INVALID');
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

function managedPath(tenantId, documentId, extension) {
  requireTenantSegment(tenantId);
  const root = path.resolve(String(config.knowledgeResourceRoot || ''));
  const relative = path.join('managed', tenantId, `${documentId}${extension}`);
  const target = path.resolve(root, relative);
  if (!target.startsWith(root + path.sep)) throw new HttpError(400, '知识原件路径无效', 'KNOWLEDGE_PATH_INVALID');
  assertDirectoryChain(root, target);
  return { root, relative: relative.split(path.sep).join('/'), target };
}

function legacySourcePath(storageKey) {
  const root = path.resolve(String(config.uploadDir || ''));
  if (typeof storageKey !== 'string' || !storageKey || storageKey.includes('\0') || path.isAbsolute(storageKey) || path.win32.isAbsolute(storageKey)) {
    throw new HttpError(404, '上传原件不存在', 'KNOWLEDGE_SOURCE_NOT_FOUND');
  }
  const target = path.resolve(root, ...storageKey.replaceAll('\\', '/').split('/'));
  if (!target.startsWith(root + path.sep)) throw new HttpError(404, '上传原件不存在', 'KNOWLEDGE_SOURCE_NOT_FOUND');
  assertDirectoryChain(root, target);
  return target;
}

function matchesMimeSignature(prefix, mime) {
  const starts = (bytes) => prefix.length >= bytes.length && prefix.subarray(0, bytes.length).equals(bytes);
  if (mime === 'application/pdf') return prefix.includes(Buffer.from('%PDF-'));
  if (mime === 'image/png') return starts(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === 'image/jpeg') return starts(Buffer.from([0xff, 0xd8, 0xff]));
  if (mime === 'image/webp') return starts(Buffer.from('RIFF')) && prefix.subarray(8, 12).toString() === 'WEBP';
  if (mime === 'application/msword') return starts(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    || mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') {
    return starts(Buffer.from([0x50, 0x4b, 0x03, 0x04])) || starts(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  }
  return true;
}

async function copySource(file, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  assertDirectoryChain(path.resolve(String(config.knowledgeResourceRoot || '')), target);
  const temporary = `${target}.${newId()}.tmp`;
  const hash = createHash('sha256');
  let size = 0;
  let prefix = Buffer.alloc(0);
  let handle;
  try {
    let source;
    if (file.storage_backend === 's3') {
      const url = createPlaybackUrl(file.storage_key, 's3');
      if (!url) throw new HttpError(503, '对象存储暂不可用', 'OBJECT_STORAGE_UNAVAILABLE');
      const response = await fetch(url, { signal: AbortSignal.timeout(900000) });
      if (!response.ok || !response.body) throw new HttpError(502, '读取上传原件失败', 'KNOWLEDGE_SOURCE_READ_FAILED');
      source = Readable.fromWeb(response.body);
    } else {
      const objectStored = file.storage_backend === 'local' || Boolean(file.upload_expires_at) || String(file.storage_key || '').startsWith('media/');
      const sourcePath = objectStored ? localStoragePath(file.storage_key) : legacySourcePath(file.storage_key);
      handle = await fs.promises.open(sourcePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      const stat = await handle.stat();
      if (!stat.isFile()) throw new HttpError(404, '上传原件不存在', 'KNOWLEDGE_SOURCE_NOT_FOUND');
      source = handle.createReadStream();
    }
    await pipeline(source, async function* (stream) {
      for await (const chunk of stream) {
        size += chunk.length;
        if (size > config.mediaMaxBytes) throw new HttpError(413, '上传原件超过大小限制', 'KNOWLEDGE_SOURCE_TOO_LARGE');
        if (prefix.length < 1024) prefix = Buffer.concat([prefix, chunk.subarray(0, 1024 - prefix.length)]);
        hash.update(chunk);
        yield chunk;
      }
    }, fs.createWriteStream(temporary, { flags: 'wx' }));
    return { temporary, checksum: hash.digest('hex'), sizeBytes: size, prefix };
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    if (error instanceof HttpError) throw error;
    if (error.code === 'ENOENT') throw new HttpError(404, '上传原件不存在', 'KNOWLEDGE_SOURCE_NOT_FOUND');
    throw new HttpError(502, '读取上传原件失败', 'KNOWLEDGE_SOURCE_READ_FAILED');
  } finally {
    await handle?.close().catch(() => {});
  }
}

function installSource(temporary, target) {
  assertDirectoryChain(path.resolve(String(config.knowledgeResourceRoot || '')), target);
  const backup = `${target}.${newId()}.bak`;
  const hadTarget = fs.existsSync(target);
  if (hadTarget) {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink() || !stat.isFile()) throw new HttpError(400, '知识原件路径无效', 'KNOWLEDGE_PATH_INVALID');
    fs.renameSync(target, backup);
  }
  try {
    fs.renameSync(temporary, target);
  } catch (error) {
    if (hadTarget) fs.renameSync(backup, target);
    throw error;
  }
  return {
    rollback() {
      fs.rmSync(target, { force: true });
      if (hadTarget) fs.renameSync(backup, target);
    },
    finish() { fs.rmSync(backup, { force: true }); },
  };
}

function removePreviousManagedSource(user, document, currentRelative) {
  if (!document || document.tenantId !== user.tenantId) return;
  const relative = String(document.sourceFile || '').replaceAll('\\', '/');
  if (!relative.startsWith(`managed/${user.tenantId}/`) || relative === currentRelative) return;
  const root = path.resolve(String(config.knowledgeResourceRoot || ''));
  const target = path.resolve(root, ...relative.split('/'));
  const managedRoot = path.join(root, 'managed', user.tenantId);
  if (!target.startsWith(managedRoot + path.sep)) return;
  try {
    assertDirectoryChain(root, target);
    const stat = fs.lstatSync(target);
    if (!stat.isSymbolicLink() && stat.isFile()) fs.rmSync(target, { force: true });
  } catch (error) {
    console.error('已替换知识资源，但清理旧原件失败：', error.message);
  }
}

function cleanOptionalText(value, maximum, label) {
  const text = String(value ?? '').trim();
  if (text.length > maximum) throw new HttpError(422, label + '过长', 'INVALID_KNOWLEDGE_PASSAGES');
  return text;
}

function nonNegativeInteger(value, fallback, label) {
  const number = value === undefined || value === null || value === '' ? fallback : Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw new HttpError(422, label + '必须是非负整数', 'INVALID_KNOWLEDGE_PASSAGES');
  return number;
}

function normalizePassages(documentId, kind, passages) {
  if (!Array.isArray(passages) || passages.length > 10000) throw new HttpError(422, 'passages 必须为最多 10000 项的数组', 'INVALID_KNOWLEDGE_PASSAGES');
  const ids = new Set();
  return passages.map((passage, position) => {
    if (!passage || typeof passage !== 'object' || Array.isArray(passage)) throw new HttpError(422, '知识片段格式无效', 'INVALID_KNOWLEDGE_PASSAGE');
    if (passage.documentId !== undefined && passage.documentId !== documentId) throw new HttpError(422, '知识片段 documentId 与资源不一致', 'INVALID_KNOWLEDGE_PASSAGE');
    const text = typeof passage.text === 'string' ? passage.text.trim() : '';
    if (!text || text.length > 20000) throw new HttpError(422, `第 ${position + 1} 个片段正文无效`, 'INVALID_KNOWLEDGE_PASSAGE');
    const id = cleanOptionalText(passage.id || `${documentId}-passage-${position + 1}`, 180, '知识片段 ID');
    if (!id || ids.has(id)) throw new HttpError(422, '知识片段 ID 不能为空或重复', 'INVALID_KNOWLEDGE_PASSAGE');
    ids.add(id);
    return {
      id, documentId, sourceType: kind,
      ch: nonNegativeInteger(passage.ch, 0, '章节序号'),
      code: cleanOptionalText(passage.code, 80, '章节代码'),
      title: cleanOptionalText(passage.title || passage.chapter, 240, '片段标题'),
      chapter: cleanOptionalText(passage.chapter, 240, '章节标题'),
      section: cleanOptionalText(passage.section, 240, '节标题'),
      slide: nonNegativeInteger(passage.slide, 0, '页码'),
      locator: cleanOptionalText(passage.locator, 240, '定位信息'),
      chunkIndex: nonNegativeInteger(passage.chunkIndex, position, '片段序号'),
      quality: cleanOptionalText(passage.quality || 'imported', 80, '片段质量标记') || 'imported',
      text,
    };
  });
}

function normalizeChapters(chapters) {
  if (chapters === undefined) return [];
  if (!Array.isArray(chapters) || chapters.length > 1000) throw new HttpError(422, 'chapters 必须为最多 1000 项的数组', 'INVALID_KNOWLEDGE_CHAPTERS');
  const codes = new Set();
  return chapters.map((chapter) => {
    if (!chapter || typeof chapter !== 'object' || Array.isArray(chapter)) throw new HttpError(422, '章节格式无效', 'INVALID_KNOWLEDGE_CHAPTERS');
    const code = cleanOptionalText(chapter.code, 80, '章节代码');
    if (!code || codes.has(code)) throw new HttpError(422, '章节代码不能为空或重复', 'INVALID_KNOWLEDGE_CHAPTERS');
    codes.add(code);
    return { code, title: cleanOptionalText(chapter.title || code, 240, '章节标题') || code, slideCount: nonNegativeInteger(chapter.slideCount, 0, '章节页数') };
  });
}

function assertManagedDocument(user, document) {
  if (!document) throw new HttpError(404, '知识资源不存在', 'KNOWLEDGE_RESOURCE_NOT_FOUND');
  if (document.tenantId === undefined) {
    throw new HttpError(403, '官方共享知识资源只读，不能由租户管理员修改', 'KNOWLEDGE_RESOURCE_READ_ONLY');
  }
  if (document.tenantId !== user.tenantId) {
    throw new HttpError(404, '知识资源不存在', 'KNOWLEDGE_RESOURCE_NOT_FOUND');
  }
}

function validatePassagesForDocument(document, passages) {
  let normalized;
  try { normalized = normalizePassages(document.id, document.kind, passages); }
  catch (error) {
    throw new HttpError(422, '知识资源片段校验失败：' + error.message, 'INVALID_KNOWLEDGE_PASSAGE');
  }
  if (normalized.length !== document.passageCount) throw new HttpError(422, '知识资源片段计数不一致', 'KNOWLEDGE_PASSAGE_COUNT_MISMATCH');
  return normalized;
}

async function audit(user, action, documentId, detail) {
  await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
    VALUES (?, ?, ?, ?, 'knowledge_resources', ?, ?)`, newId(), user.tenantId, user.id, action, documentId, JSON.stringify(detail));
}

export async function listKnowledgeResources(user, status = '') {
  requireAdmin(user);
  if (status && !managedStatuses.has(status)) throw new HttpError(422, '资源状态无效', 'INVALID_KNOWLEDGE_STATUS');
  const catalog = readJson(config.knowledgeCatalogPath, emptyCatalog());
  const items = catalog.documents
    // Only entries with no tenant marker are legacy official resources. Explicit
    // null/empty markers are not compatibility resources and must not cross tenants.
    .filter((document) => document.tenantId === undefined || document.tenantId === user.tenantId)
    .map((document) => ({ ...document, status: document.status ?? 'published' }))
    .filter((document) => !status || document.status === status)
    .sort((a, b) => String(b.updatedAt || b.generatedAt || '').localeCompare(String(a.updatedAt || a.generatedAt || '')) || a.id.localeCompare(b.id));
  return { items, generation: catalog.generation };
}

export async function importKnowledgeResource(user, payload = {}) {
  requireAdmin(user);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new HttpError(422, '请求内容格式无效', 'VALIDATION_ERROR');
  const fileId = String(payload.fileId || '');
  if (!fileId) throw new HttpError(400, 'fileId 不能为空', 'VALIDATION_ERROR');
  const file = await get('SELECT * FROM files WHERE id = ? AND tenant_id = ? AND status = ?', fileId, user.tenantId, 'ready');
  if (!file) throw new HttpError(404, '上传文件不存在或尚未就绪', 'KNOWLEDGE_FILE_NOT_READY');
  const kind = String(payload.kind || '');
  if (!publicTypes.has(kind)) throw new HttpError(422, '资源类型不在公开允许范围', 'INVALID_KNOWLEDGE_KIND');
  const title = String(payload.title || '').trim();
  if (!title || title.length > 240) throw new HttpError(400, '资源标题不能为空或过长', 'VALIDATION_ERROR');
  const documentId = String(payload.documentId || newId());
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(documentId)) throw new HttpError(400, '资源 ID 格式无效', 'INVALID_KNOWLEDGE_ID');
  if (payload.publishNow !== undefined && typeof payload.publishNow !== 'boolean') throw new HttpError(422, 'publishNow 必须为布尔值', 'VALIDATION_ERROR');
  const extension = path.extname(String(file.name || '')).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10) || mimeExtensions[file.mime] || '.bin';
  const mime = normalizeMime(file.mime);
  if (!validMime(mime)) throw new HttpError(422, '上传文件 MIME 类型无效', 'INVALID_FILE_MIME');
  if (extensionMimes.has(extension) && extensionMimes.get(extension) !== mime) throw new HttpError(422, '上传文件扩展名与 MIME 类型不一致', 'KNOWLEDGE_MIME_MISMATCH');
  if (!Number.isSafeInteger(Number(file.size)) || Number(file.size) < 1 || Number(file.size) > config.mediaMaxBytes) {
    throw new HttpError(422, '上传文件大小无效', 'KNOWLEDGE_SOURCE_SIZE_MISMATCH');
  }
  if (file.checksum_sha256 && !validChecksum(file.checksum_sha256)) throw new HttpError(422, '上传文件校验值无效', 'INVALID_CHECKSUM');
  const passages = normalizePassages(documentId, kind, payload.passages === undefined ? [] : payload.passages);
  const chapters = normalizeChapters(payload.chapters);
  const version = String(payload.version || '').trim().slice(0, 180);
  const status = payload.publishNow === true ? 'published' : 'draft';

  return await withPublishLock(async () => {
    const catalog = readJson(config.knowledgeCatalogPath, emptyCatalog());
    const index = readJson(config.knowledgeSearchIndexPath, emptyIndex());
    if (!Array.isArray(catalog.documents) || !Array.isArray(index.passages) || !Array.isArray(index.chapters)) {
      throw new HttpError(503, '知识目录或索引结构无效', 'KNOWLEDGE_CATALOG_INVALID');
    }
    const existing = catalog.documents.find((document) => document.id === documentId);
    if (existing) assertManagedDocument(user, existing);
    if (existing && (existing.status ?? 'published') === 'published') throw new HttpError(409, '已发布资源不能直接覆盖，请先撤回', 'KNOWLEDGE_RESOURCE_PUBLISHED');
    const passageIds = new Set(index.passages.filter((passage) => passage.documentId !== documentId).map((passage) => passage.id));
    if (passages.some((passage) => passageIds.has(passage.id))) throw new HttpError(422, '知识片段 ID 已存在', 'INVALID_KNOWLEDGE_PASSAGE');

    const destination = managedPath(user.tenantId, documentId, extension);
    const copied = await copySource(file, destination.target);
    let installed;
    let committed;
    try {
      if (copied.sizeBytes !== Number(file.size)) throw new HttpError(422, '上传原件大小与文件记录不一致', 'KNOWLEDGE_SOURCE_SIZE_MISMATCH');
      if (!matchesMimeSignature(copied.prefix, mime)) throw new HttpError(422, '上传原件内容与 MIME 类型不一致', 'KNOWLEDGE_MIME_MISMATCH');
      if (file.checksum_sha256 && file.checksum_sha256 !== copied.checksum) throw new HttpError(422, '上传原件校验值不一致', 'KNOWLEDGE_CHECKSUM_MISMATCH');
      const timestamp = now();
      const document = {
        id: documentId, tenantId: user.tenantId, title, kind, version: version || copied.checksum,
        checksumSha256: copied.checksum, sourceFile: destination.relative, mediaType: mime,
        sizeBytes: copied.sizeBytes, passageCount: passages.length,
        visibility: 'authenticated_all_users', status,
        sourceFileId: file.id, sourceStorageBackend: file.storage_backend,
        createdAt: existing?.createdAt || timestamp, updatedAt: timestamp,
        ...(status === 'published' ? { publishedAt: timestamp } : {}),
      };
      catalog.documents = catalog.documents.filter((item) => item.id !== documentId);
      catalog.documents.push(document);
      index.passages = index.passages.filter((passage) => passage.documentId !== documentId);
      index.passages.push(...passages);
      if (chapters.length) {
        const chapterMap = new Map((index.chapters || []).map((chapter) => [chapter.code, chapter]));
        for (const chapter of chapters) chapterMap.set(chapter.code, chapter);
        index.chapters = [...chapterMap.values()];
      }
      installed = installSource(copied.temporary, destination.target);
      committed = writeCatalog(catalog, index);
      await audit(user, status === 'published' ? 'publish' : 'import', documentId, {
        title, kind, checksum: copied.checksum, sizeBytes: copied.sizeBytes, mime,
        passageCount: passages.length, status, fileId,
      });
      committed.finish();
      installed.finish();
      removePreviousManagedSource(user, existing, destination.relative);
      return document;
    } catch (error) {
      if (committed) committed.rollback();
      if (installed) installed.rollback();
      fs.rmSync(copied.temporary, { force: true });
      throw error;
    }
  });
}

export async function setKnowledgeResourceStatus(user, documentId, status) {
  requireAdmin(user);
  if (!['published', 'withdrawn', 'archived'].includes(status)) throw new HttpError(422, '资源状态无效', 'INVALID_KNOWLEDGE_STATUS');
  return await withPublishLock(async () => {
    const catalog = readJson(config.knowledgeCatalogPath, emptyCatalog());
    const index = readJson(config.knowledgeSearchIndexPath, emptyIndex());
    const document = catalog.documents.find((item) => item.id === documentId);
    assertManagedDocument(user, document);
    document.status = document.status ?? 'published';
    if (document.status === status) return document;
    const allowed = {
      draft: new Set(['published', 'archived']),
      withdrawn: new Set(['published', 'archived']),
      archived: new Set(['published']),
      published: new Set(['withdrawn']),
    };
    if (!allowed[document.status]?.has(status)) throw new HttpError(409, '当前资源状态不允许此操作', 'KNOWLEDGE_STATUS_TRANSITION_INVALID');
    const documentPassages = index.passages.filter((passage) => passage.documentId === documentId);
    if (status === 'published') {
      validatePassagesForDocument(document, documentPassages);
      const otherPassageIds = new Set(index.passages.filter((passage) => passage.documentId !== documentId).map((passage) => passage.id));
      if (documentPassages.some((passage) => otherPassageIds.has(passage.id))) {
        throw new HttpError(422, '知识片段 ID 已存在', 'INVALID_KNOWLEDGE_PASSAGE');
      }
      try { validateKnowledgeResourceSource(document, { verifyChecksum: true }); }
      catch (error) {
        throw new HttpError(409, '知识原件校验失败，不能发布：' + error.message, 'KNOWLEDGE_SOURCE_STALE');
      }
    }
    const previousStatus = document.status;
    const timestamp = now();
    document.status = status;
    document.updatedAt = timestamp;
    if (status === 'published') document.publishedAt = timestamp;
    if (status === 'withdrawn') document.withdrawnAt = timestamp;
    const committed = writeCatalog(catalog, index);
    try {
      await audit(user, status === 'published' ? 'publish' : status === 'withdrawn' ? 'withdraw' : 'archive', documentId, { previousStatus, status, checksum: document.checksumSha256 });
    } catch (error) {
      committed.rollback();
      throw error;
    }
    committed.finish();
    return document;
  });
}

export async function deleteKnowledgeResource(user, documentId) {
  requireAdmin(user);
  return await withPublishLock(async () => {
    const catalog = readJson(config.knowledgeCatalogPath, emptyCatalog());
    const index = readJson(config.knowledgeSearchIndexPath, emptyIndex());
    const document = catalog.documents.find((item) => item.id === documentId);
    assertManagedDocument(user, document);
    if ((document.status ?? 'published') === 'published') throw new HttpError(409, '已发布资源不能删除，请先撤回', 'KNOWLEDGE_RESOURCE_PUBLISHED');
    let target = '';
    let quarantine = '';
    const relative = String(document.sourceFile || '').replaceAll('\\', '/');
    // Never delete files belonging to the legacy official source tree. Only an
    // imported, tenant-owned managed copy is eligible for physical removal.
    if (document.tenantId === user.tenantId && relative.startsWith(`managed/${user.tenantId}/`)) {
      const root = path.resolve(String(config.knowledgeResourceRoot || ''));
      target = path.resolve(root, ...relative.split('/'));
      if (!target.startsWith(path.join(root, 'managed', user.tenantId) + path.sep)) throw new HttpError(400, '知识原件路径无效', 'KNOWLEDGE_PATH_INVALID');
      assertDirectoryChain(root, target);
      if (fs.existsSync(target)) {
        const stat = fs.lstatSync(target);
        if (stat.isSymbolicLink() || !stat.isFile()) throw new HttpError(400, '知识原件路径无效', 'KNOWLEDGE_PATH_INVALID');
        quarantine = `${target}.${newId()}.delete`;
        fs.renameSync(target, quarantine);
      }
    }
    catalog.documents = catalog.documents.filter((item) => item.id !== documentId);
    index.passages = index.passages.filter((passage) => passage.documentId !== documentId);
    let committed;
    try {
      committed = writeCatalog(catalog, index);
      await audit(user, 'delete', documentId, { previousStatus: document.status ?? 'published', checksum: document.checksumSha256 });
      committed.finish();
    } catch (error) {
      if (committed) committed.rollback();
      if (quarantine && fs.existsSync(quarantine)) fs.renameSync(quarantine, target);
      throw error;
    }
    if (quarantine) fs.rmSync(quarantine, { force: true });
    return { id: documentId };
  });
}

export function getPublishedKnowledgeResource(user, documentId) {
  if (!user) throw new HttpError(401, '请先登录', 'UNAUTHORIZED');
  return publishedKnowledgeResource(documentId);
}

export function getPublishedKnowledgeResourceFile(user, documentId) {
  if (!user) throw new HttpError(401, '请先登录', 'UNAUTHORIZED');
  return publicKnowledgeResourcePath(documentId);
}

export function knowledgeLibrarySummary() {
  const library = publicKnowledgeLibrary();
  return { generation: library.generation, documents: library.documents.size, passages: library.passages.length };
}
