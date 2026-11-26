import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from '../config.mjs';
import { HttpError } from '../auth.mjs';

let cached;
const publicTypes = new Set(['courseware', 'textbook', 'syllabus']);
const managedStatuses = new Set(['draft', 'withdrawn', 'published', 'archived']);
const publicDocumentFields = [
  'id', 'title', 'kind', 'version', 'mediaType', 'sizeBytes', 'passageCount',
  'visibility', 'status', 'createdAt', 'updatedAt', 'publishedAt', 'withdrawnAt',
];
const publicPassageFields = [
  'id', 'documentId', 'sourceType', 'ch', 'code', 'title', 'chapter', 'section',
  'slide', 'locator', 'chunkIndex', 'quality', 'text',
];

function pickPublicFields(value, fields) {
  return Object.fromEntries(fields.filter((field) => value[field] !== undefined).map((field) => [field, value[field]]));
}

function publicDocumentDto(document) {
  return pickPublicFields(document, publicDocumentFields);
}

function publicPassageDto(passage, document) {
  return {
    ...pickPublicFields(passage, publicPassageFields),
    documentTitle: document.title,
    documentVersion: document.version,
    resourceDownloadUrl: '/api/knowledge/resources/' + encodeURIComponent(document.id) + '/download',
  };
}

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    throw new HttpError(503, label + '暂不可用：' + error.message, 'KNOWLEDGE_INDEX_UNAVAILABLE');
  }
}

function safeRelativePath(value) {
  const relative = String(value || '').replaceAll('\\', '/');
  if (!relative || path.posix.isAbsolute(relative) || path.win32.isAbsolute(relative)
    || relative.split('/').some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new HttpError(503, '知识资源目录包含无效路径', 'KNOWLEDGE_CATALOG_INVALID');
  }
  return relative;
}

function checkedRoot(root) {
  let stat;
  let real;
  try {
    stat = fs.lstatSync(root);
    real = fs.realpathSync(root);
  } catch {
    throw new HttpError(503, '知识资源根目录不可用', 'KNOWLEDGE_INDEX_UNAVAILABLE');
  }
  if (stat.isSymbolicLink() || !stat.isDirectory() || real !== root) {
    throw new HttpError(503, '知识资源根目录不能是符号链接', 'KNOWLEDGE_CATALOG_INVALID');
  }
  return real;
}

function assertNoSymlinkComponents(root, target) {
  let current = root;
  const relative = path.relative(root, target);
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) throw new HttpError(503, '知识资源路径不能包含符号链接', 'KNOWLEDGE_CATALOG_INVALID');
      if (current !== target && !stat.isDirectory()) throw new HttpError(503, '知识资源路径无效', 'KNOWLEDGE_CATALOG_INVALID');
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error.code !== 'ENOENT') throw new HttpError(503, '知识资源路径不可读', 'KNOWLEDGE_CATALOG_INVALID');
    }
  }
}

/**
 * Resolve and validate a catalog source without trusting a client supplied path.
 * Checksum verification is deliberately opt-in: publishing/import verifies it, while
 * high-frequency search and download metadata checks avoid re-hashing large files.
 */
export function validateKnowledgeResourceSource(document, { verifyChecksum = false } = {}) {
  const root = checkedRoot(path.resolve(String(config.knowledgeResourceRoot || '')));
  const relative = safeRelativePath(document.sourceFile);
  const target = path.resolve(root, ...relative.split('/'));
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new HttpError(503, '知识资源路径越界', 'KNOWLEDGE_CATALOG_INVALID');
  }
  assertNoSymlinkComponents(root, target);
  let handle;
  try {
    handle = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const stat = fs.fstatSync(handle);
    if (!stat.isFile() || stat.size !== Number(document.sizeBytes)) {
      throw new HttpError(503, '知识资源原件与发布目录不一致：' + document.id, 'KNOWLEDGE_SOURCE_STALE');
    }
    if (verifyChecksum) {
      const hash = createHash('sha256');
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      let position = 0;
      while (position < stat.size) {
        const length = fs.readSync(handle, buffer, 0, Math.min(buffer.length, stat.size - position), position);
        if (!length) throw new Error('文件读取提前结束');
        hash.update(buffer.subarray(0, length));
        position += length;
      }
      if (hash.digest('hex') !== document.checksumSha256) {
        throw new HttpError(503, '知识资源原件校验值不一致：' + document.id, 'KNOWLEDGE_SOURCE_STALE');
      }
    }
    return target;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error.code === 'ENOENT') throw new HttpError(503, '知识资源原件缺失：' + document.id, 'KNOWLEDGE_SOURCE_MISSING');
    throw new HttpError(503, '知识资源原件不可读：' + document.id, 'KNOWLEDGE_SOURCE_MISSING');
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
  }
}

function normalizeDocument(document) {
  // Catalogs produced before status management was introduced contain published
  // official resources only. Treat that legacy shape as published, not invalid.
  const normalized = { ...document, status: document.status ?? 'published' };
  if (!managedStatuses.has(normalized.status)
    || normalized.visibility !== 'authenticated_all_users'
    || !publicTypes.has(normalized.kind)
    || typeof normalized.id !== 'string' || !/^[a-zA-Z0-9_-]{1,180}$/.test(normalized.id)
    || typeof normalized.title !== 'string' || !normalized.title.trim()
    || !/^[0-9a-f]{64}$/.test(normalized.checksumSha256 || '')
    || !Number.isSafeInteger(Number(normalized.sizeBytes)) || Number(normalized.sizeBytes) < 1
    || !Number.isSafeInteger(Number(normalized.passageCount)) || Number(normalized.passageCount) < 0
    || typeof normalized.sourceFile !== 'string' || typeof normalized.mediaType !== 'string') {
    throw new HttpError(503, '公共知识文档条目无效', 'KNOWLEDGE_CATALOG_INVALID');
  }
  safeRelativePath(normalized.sourceFile);
  if (normalized.tenantId !== undefined && (typeof normalized.tenantId !== 'string' || !normalized.tenantId)) {
    throw new HttpError(503, '公共知识文档租户标记无效', 'KNOWLEDGE_CATALOG_INVALID');
  }
  return normalized;
}

function publicChapters(index, passages, hasUnpublishedDocuments) {
  if (!Array.isArray(index.chapters)) throw new HttpError(503, '公共知识目录结构无效', 'KNOWLEDGE_CATALOG_INVALID');
  if (!hasUnpublishedDocuments) return index.chapters;
  // Imported chapters are management metadata until at least one of their
  // passages is published. Never leak draft/withdrawn chapter titles.
  const codes = new Set(passages.map((passage) => passage.code).filter(Boolean));
  return index.chapters.filter((chapter) => chapter && codes.has(chapter.code));
}

export function publicKnowledgeLibrary() {
  const catalogPath = config.knowledgeCatalogPath;
  const indexPath = config.knowledgeSearchIndexPath;
  const root = path.resolve(String(config.knowledgeResourceRoot || ''));
  let catalogStat; let indexStat;
  try {
    catalogStat = fs.statSync(catalogPath);
    indexStat = fs.statSync(indexPath);
  } catch (error) {
    throw new HttpError(503, '公共知识目录或搜索索引缺失：' + error.message, 'KNOWLEDGE_INDEX_UNAVAILABLE');
  }
  if (cached && cached.catalogPath === catalogPath && cached.indexPath === indexPath
    && cached.root === root && cached.catalogMtime === catalogStat.mtimeMs && cached.indexMtime === indexStat.mtimeMs
    && cached.catalogSize === catalogStat.size && cached.indexSize === indexStat.size) return cached.value;

  const catalog = readJson(catalogPath, '公共知识目录');
  const index = readJson(indexPath, '公共知识索引');
  if (catalog.schemaVersion !== 1 || index.schemaVersion !== 1 || !catalog.generation || catalog.generation !== index.generation) {
    throw new HttpError(503, '公共知识目录与索引版本不匹配', 'KNOWLEDGE_INDEX_GENERATION_MISMATCH');
  }
  if (!Array.isArray(catalog.documents) || !Array.isArray(index.passages)) {
    throw new HttpError(503, '公共知识目录结构无效', 'KNOWLEDGE_CATALOG_INVALID');
  }
  const documents = new Map();
  const managementDocuments = new Map();
  for (const rawDocument of catalog.documents) {
    const document = normalizeDocument(rawDocument);
    if (managementDocuments.has(document.id)) throw new HttpError(503, '公共知识文档 ID 重复', 'KNOWLEDGE_CATALOG_INVALID');
    managementDocuments.set(document.id, document);
    // An unpublished resource must never make the published library unavailable.
    if (document.status === 'published') {
      validateKnowledgeResourceSource(document);
      documents.set(document.id, publicDocumentDto(document));
    }
  }
  const passages = [];
  const passageIds = new Set();
  const passageCounts = new Map();
  for (const passage of index.passages) {
    const document = documents.get(passage.documentId);
    if (!document) continue;
    if (typeof passage.id !== 'string' || !passage.id || passageIds.has(passage.id)
      || passage.sourceType !== document.kind || typeof passage.text !== 'string' || !passage.text.trim()) {
      throw new HttpError(503, '知识检索片段缺少有效原件来源', 'KNOWLEDGE_CATALOG_INVALID');
    }
    passageIds.add(passage.id);
    passageCounts.set(document.id, (passageCounts.get(document.id) || 0) + 1);
    passages.push(publicPassageDto(passage, document));
  }
  for (const document of documents.values()) {
    if (document.passageCount !== (passageCounts.get(document.id) || 0)) {
      throw new HttpError(503, '公共知识文档片段计数不一致', 'KNOWLEDGE_CATALOG_INVALID');
    }
  }
  const publishedCount = documents.size;
  const managedCount = managementDocuments.size;
  if (![publishedCount, managedCount].includes(Number(catalog.counts?.documents))
    || ![passages.length, index.passages.length].includes(Number(catalog.counts?.passages))) {
    throw new HttpError(503, '公共知识目录计数不一致', 'KNOWLEDGE_CATALOG_INVALID');
  }
  const chapters = publicChapters(index, passages, publishedCount !== managedCount);
  const value = Object.freeze({
    generation: catalog.generation, meta: index.meta || {}, chapters, documents,
    managementDocuments, passages,
  });
  cached = {
    catalogPath, indexPath, root, catalogMtime: catalogStat.mtimeMs, indexMtime: indexStat.mtimeMs,
    catalogSize: catalogStat.size, indexSize: indexStat.size, value,
  };
  return value;
}

export function publicKnowledgePayload() {
  const library = publicKnowledgeLibrary();
  return { meta: library.meta, chapters: library.chapters, passages: library.passages };
}

export function isPublishedKnowledgePassage(id) {
  return publicKnowledgeLibrary().passages.some((passage) => passage.id === id);
}

export function publishedKnowledgePassages(ids) {
  const library = publicKnowledgeLibrary();
  const byId = new Map(library.passages.map((passage) => [passage.id, passage]));
  const results = ids.map((id) => byId.get(id)).filter(Boolean);
  return results.length === ids.length ? results : null;
}

export function publishedKnowledgePassage(id) {
  return publicKnowledgeLibrary().passages.find((passage) => passage.id === id) || null;
}

export function publishedKnowledgeResource(id) {
  return publicKnowledgeLibrary().documents.get(id) || null;
}

export function publicKnowledgeResourcePath(id) {
  const library = publicKnowledgeLibrary();
  const document = library.managementDocuments.get(id);
  if (!document || document.status !== 'published') throw new HttpError(404, '知识原件不存在或未发布', 'KNOWLEDGE_RESOURCE_NOT_FOUND');
  return { document, path: validateKnowledgeResourceSource(document) };
}

export function clearPublicKnowledgeCache() {
  cached = undefined;
}
