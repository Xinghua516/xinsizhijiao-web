import { createHash } from 'node:crypto';
import { HttpError } from '../auth.mjs';
import { all, get, newId, now, run, transaction } from '../db.mjs';
import { accessibleCourseIds, assertRole } from './authorization.mjs';

const NOTE_ENTITY_TYPE = 'knowledge_note';

const parseJson = (value, fallback) => {
  try { return JSON.parse(value); } catch { return fallback; }
};

const parseTags = (value) => {
  const tags = parseJson(value, []);
  return Array.isArray(tags) ? tags : [];
};

function mapNote(row) {
  return {
    id: row.id, course_id: row.course_id, title: row.title, content_md: row.content_md,
    tags: parseTags(row.tags_json), folder: row.folder, created_by: row.created_by,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}

function mapRevision(row) {
  return { ...row, content: parseJson(row.content_json, {}) };
}

async function visibleCourseIds(user) {
  return await accessibleCourseIds(user);
}

async function accessibleNote(user, id, courseIds = null) {
  courseIds ||= await visibleCourseIds(user);
  const note = await get('SELECT * FROM knowledge_notes WHERE id = ? AND tenant_id = ?', id, user.tenantId);
  if (!note || !courseIds.includes(note.course_id)) throw new HttpError(404, '知识点不存在');
  return note;
}

async function writableNote(user, id) {
  assertRole(user, ['teacher', 'admin']);
  return await accessibleNote(user, id);
}

function noteContent(note) {
  return {
    title: note.title,
    content_md: note.content_md,
    tags: parseTags(note.tags_json),
    folder: note.folder,
  };
}

async function audit(user, action, entityId, detail = {}) {
  await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
    VALUES (?, ?, ?, ?, 'knowledge_notes', ?, ?)`, newId(), user.tenantId, user.id, action, entityId, JSON.stringify(detail));
}

async function addNoteRevision(user, note) {
  const latest = await get(`SELECT MAX(revision) AS revision FROM content_revisions
    WHERE tenant_id = ? AND entity_type = ? AND entity_id = ?`, user.tenantId, NOTE_ENTITY_TYPE, note.id);
  await run(`INSERT INTO content_revisions(id, tenant_id, entity_type, entity_id, revision, content_json, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, newId(), user.tenantId, NOTE_ENTITY_TYPE, note.id,
  Number(latest?.revision || 0) + 1, JSON.stringify(noteContent(note)), user.id, now());
}

export async function listNotes(user, { courseId, folder, tag, query } = {}) {
  const courseIds = await visibleCourseIds(user);
  if (!courseIds.length) return [];
  const where = ['n.tenant_id = ?', `n.course_id IN (${courseIds.map(() => '?').join(',')})`];
  const params = [user.tenantId, ...courseIds];
  if (courseId) { where.push('n.course_id = ?'); params.push(courseId); }
  if (folder) { where.push('n.folder = ?'); params.push(folder); }
  if (tag) {
    where.push('EXISTS (SELECT 1 FROM jsonb_array_elements_text(n.tags_json::jsonb) AS note_tag(value) WHERE note_tag.value = ?)');
    params.push(tag);
  }
  if (query) { where.push('(n.title LIKE ? OR n.content_md LIKE ?)'); params.push(`%${query}%`, `%${query}%`); }
  return (await all(`SELECT n.* FROM knowledge_notes n WHERE ${where.join(' AND ')} ORDER BY n.updated_at DESC`, ...params)).map(mapNote);
}

export async function getNote(user, id) {
  const courseIds = await visibleCourseIds(user);
  const note = await accessibleNote(user, id, courseIds);
  const coursePlaceholders = courseIds.map(() => '?').join(',');
  const outgoing = await all(`SELECT l.id, l.label, n.id AS target_id, n.title AS target_title FROM knowledge_links l
    JOIN knowledge_notes n ON n.id = l.target_id
    WHERE l.source_id = ? AND n.tenant_id = ? AND n.course_id IN (${coursePlaceholders})`, id, user.tenantId, ...courseIds);
  const backlinks = await all(`SELECT l.id, l.label, n.id AS source_id, n.title AS source_title FROM knowledge_links l
    JOIN knowledge_notes n ON n.id = l.source_id
    WHERE l.target_id = ? AND n.tenant_id = ? AND n.course_id IN (${coursePlaceholders})`, id, user.tenantId, ...courseIds);
  const materials = await all(`SELECT m.* FROM knowledge_note_materials nm JOIN materials m ON m.id = nm.material_id
    WHERE nm.note_id = ? AND m.tenant_id = ? AND m.course_id IN (${coursePlaceholders})`, id, user.tenantId, ...courseIds);
  const sources = await all('SELECT * FROM knowledge_note_sources WHERE note_id = ? ORDER BY created_at, id', id);
  const attachments = await all(`SELECT * FROM files WHERE tenant_id = ? AND entity_type = ? AND entity_id = ?
    ORDER BY created_at DESC, id DESC`, user.tenantId, NOTE_ENTITY_TYPE, id);
  const revisions = (await all(`SELECT * FROM content_revisions WHERE tenant_id = ? AND entity_type = ? AND entity_id = ?
    ORDER BY revision DESC LIMIT 20`, user.tenantId, NOTE_ENTITY_TYPE, id)).map(mapRevision);
  const analysis = await get(`SELECT result_json FROM ai_requests WHERE tenant_id = ? AND purpose = 'knowledge-analysis' AND entity_id = ?
    ORDER BY created_at DESC, id DESC LIMIT 1`, user.tenantId, id);
  return {
    ...mapNote(note), outgoing, backlinks, materials, sources, attachments, revisions,
    latestAnalysis: analysis ? parseJson(analysis.result_json, null) : null,
  };
}

async function syncLinks(noteId, content, user) {
  await run('DELETE FROM knowledge_links WHERE source_id = ?', noteId);
  const courseIds = await visibleCourseIds(user);
  if (!courseIds.length) return;
  const titles = [...new Set([...String(content).matchAll(/\[\[([^\]]+)\]\]/g)]
    .map((match) => match[1].split('|')[0].trim()))].filter(Boolean);
  const placeholders = courseIds.map(() => '?').join(',');
  for (const title of titles) {
    const target = await get(`SELECT id FROM knowledge_notes WHERE tenant_id = ? AND title = ? AND course_id IN (${placeholders}) LIMIT 1`,
      user.tenantId, title, ...courseIds);
    if (!target) continue;
    await run(`INSERT INTO knowledge_links(id, tenant_id, source_id, target_id, label) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(source_id, target_id) DO UPDATE SET label = excluded.label`,
    newId(), user.tenantId, noteId, target.id, '双向链接');
  }
}

export async function createNote(user, payload = {}) {
  assertRole(user, ['teacher', 'admin']);
  const courseIds = await visibleCourseIds(user);
  const courseId = payload.courseId || courseIds[0];
  if (!courseIds.includes(courseId)) throw new HttpError(403, '无权在该课程创建知识点');
  if (!payload.title || !String(payload.title).trim()) throw new HttpError(400, '知识点标题不能为空');
  const id = newId();
  const data = {
    title: String(payload.title).trim(),
    content_md: String(payload.content || ''),
    tags_json: JSON.stringify(Array.isArray(payload.tags) ? payload.tags : []),
    folder: String(payload.folder || '未分类'),
  };
  await transaction(async () => {
    await run(`INSERT INTO knowledge_notes(id, tenant_id, course_id, title, content_md, tags_json, folder, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, user.tenantId, courseId,
    data.title, data.content_md, data.tags_json, data.folder, user.id);
    await syncLinks(id, data.content_md, user);
    await addNoteRevision(user, { id, ...data });
  });
  await audit(user, 'create', id, { courseId, title: data.title });
  return await getNote(user, id);
}

export async function updateNote(user, id, payload = {}) {
  const note = await writableNote(user, id);
  const data = {
    title: payload.title !== undefined ? String(payload.title).trim() : note.title,
    content_md: payload.content !== undefined ? String(payload.content) : note.content_md,
    tags_json: payload.tags !== undefined ? JSON.stringify(Array.isArray(payload.tags) ? payload.tags : parseTags(note.tags_json)) : note.tags_json,
    folder: payload.folder !== undefined ? String(payload.folder || '未分类') : note.folder,
    updated_at: now(),
  };
  if (!data.title) throw new HttpError(400, '知识点标题不能为空');
  await transaction(async () => {
    await run('UPDATE knowledge_notes SET title = ?, content_md = ?, tags_json = ?, folder = ?, updated_at = ? WHERE id = ? AND tenant_id = ?',
      data.title, data.content_md, data.tags_json, data.folder, data.updated_at, id, user.tenantId);
    await syncLinks(id, data.content_md, user);
    await addNoteRevision(user, { id, ...data });
  });
  await audit(user, 'update', id, { title: data.title });
  return await getNote(user, id);
}

export async function listNoteRevisions(user, noteId) {
  await accessibleNote(user, noteId);
  return (await all(`SELECT * FROM content_revisions WHERE tenant_id = ? AND entity_type = ? AND entity_id = ?
    ORDER BY revision DESC`, user.tenantId, NOTE_ENTITY_TYPE, noteId)).map(mapRevision);
}

export async function restoreNoteRevision(user, noteId, revisionId) {
  const revision = await get(`SELECT * FROM content_revisions WHERE id = ? AND tenant_id = ? AND entity_type = ? AND entity_id = ?`,
    revisionId, user.tenantId, NOTE_ENTITY_TYPE, noteId);
  if (!revision) {
    await accessibleNote(user, noteId);
    throw new HttpError(404, '知识点版本不存在');
  }
  const content = parseJson(revision.content_json, null);
  if (!content || typeof content !== 'object' || Array.isArray(content)) throw new HttpError(400, '知识点版本内容无效');
  return await updateNote(user, noteId, {
    title: content.title,
    content: content.content_md,
    tags: Array.isArray(content.tags) ? content.tags : [],
    folder: content.folder,
  });
}

export async function deleteNote(user, id) {
  await writableNote(user, id);
  await run('DELETE FROM knowledge_notes WHERE id = ? AND tenant_id = ?', id, user.tenantId);
  await audit(user, 'delete', id);
  return { id };
}

export async function attachMaterial(user, noteId, materialId) {
  const note = await writableNote(user, noteId);
  const material = await get('SELECT * FROM materials WHERE id = ? AND tenant_id = ?', materialId, user.tenantId);
  if (!material) throw new HttpError(404, '素材不存在');
  if (!(await visibleCourseIds(user)).includes(material.course_id)) throw new HttpError(403, '无权访问素材所属课程');
  await run('INSERT INTO knowledge_note_materials(tenant_id, note_id, material_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', user.tenantId, note.id, material.id);
  return await getNote(user, noteId);
}

export async function detachMaterial(user, noteId, materialId) {
  await writableNote(user, noteId);
  await run('DELETE FROM knowledge_note_materials WHERE note_id = ? AND material_id = ?', noteId, materialId);
  return await getNote(user, noteId);
}

const sourceQueries = {
  document: {
    name: '课件文档',
    sql: `SELECT d.id, d.title, d.course_id FROM knowledge_documents d
      JOIN courses c ON c.id = d.course_id AND c.tenant_id = d.tenant_id
      WHERE d.id = ? AND d.tenant_id = ?`,
  },
  passage: {
    name: '课件片段',
    sql: `SELECT p.id, p.title, d.course_id FROM knowledge_passages p
      JOIN knowledge_documents d ON d.id = p.document_id
      JOIN courses c ON c.id = d.course_id AND c.tenant_id = d.tenant_id
      WHERE p.id = ? AND d.tenant_id = ?`,
  },
  material: {
    name: '素材',
    sql: `SELECT m.id, m.title, m.course_id FROM materials m
      JOIN courses c ON c.id = m.course_id AND c.tenant_id = m.tenant_id
      WHERE m.id = ? AND m.tenant_id = ?`,
  },
  question: {
    name: '问题',
    sql: `SELECT q.id, q.question AS title, q.course_id FROM questions q
      JOIN courses c ON c.id = q.course_id AND c.tenant_id = q.tenant_id
      WHERE q.id = ? AND q.tenant_id = ?`,
  },
  assignment: {
    name: '实践任务',
    sql: `SELECT a.id, a.title, a.course_id FROM assignments a
      JOIN courses c ON c.id = a.course_id AND c.tenant_id = a.tenant_id
      WHERE a.id = ? AND a.tenant_id = ?`,
  },
};

async function accessibleSource(user, sourceType, sourceId, courseIds = null) {
  courseIds ||= await visibleCourseIds(user);
  const config = sourceQueries[sourceType];
  if (!config) throw new HttpError(400, '不支持的来源类型');
  const source = await get(config.sql, sourceId, user.tenantId);
  if (!source) throw new HttpError(404, `${config.name}不存在`);
  if (!courseIds.includes(source.course_id)) throw new HttpError(403, `无权访问${config.name}所属课程`);
  return source;
}

export async function attachNoteSource(user, noteId, { sourceType, sourceId, label } = {}) {
  const note = await writableNote(user, noteId);
  const courseIds = await visibleCourseIds(user);
  await accessibleSource(user, sourceType, sourceId, courseIds);
  await run(`INSERT INTO knowledge_note_sources(id, tenant_id, note_id, source_type, source_id, label) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(note_id, source_type, source_id) DO UPDATE SET label = excluded.label`,
  newId(), user.tenantId, note.id, sourceType, sourceId, String(label || '').trim());
  return await getNote(user, noteId);
}

export async function detachNoteSource(user, noteId, sourceId) {
  const note = await writableNote(user, noteId);
  const link = await get('SELECT * FROM knowledge_note_sources WHERE note_id = ? AND source_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
    note.id, sourceId);
  if (!link) throw new HttpError(404, '知识点来源不存在');
  await accessibleSource(user, link.source_type, link.source_id);
  await run('DELETE FROM knowledge_note_sources WHERE note_id = ? AND source_id = ?', note.id, sourceId);
  return await getNote(user, noteId);
}

export async function listKnowledgeDocuments(user) {
  const courseIds = await visibleCourseIds(user);
  if (!courseIds.length) return [];
  const documents = await all(`SELECT * FROM knowledge_documents WHERE tenant_id = ? AND course_id IN (${courseIds.map(() => '?').join(',')})
    ORDER BY created_at DESC, id DESC`, user.tenantId, ...courseIds);
  return Promise.all(documents.map(async (document) => ({
    ...document,
    passages: await all('SELECT * FROM knowledge_passages WHERE document_id = ? ORDER BY chapter_code, slide, locator, id', document.id),
  })));
}

export async function createKnowledgeDocument(user, { courseId, title, source, version, sourceType, sourceKey, passages } = {}) {
  assertRole(user, ['teacher', 'admin']);
  const courseIds = await visibleCourseIds(user);
  const targetCourseId = courseId || courseIds[0];
  if (!courseIds.includes(targetCourseId)) throw new HttpError(403, '无权在该课程导入课件');
  if (!title || !String(title).trim()) throw new HttpError(400, '课件标题不能为空');
  if (passages !== undefined && !Array.isArray(passages)) throw new HttpError(400, '课件片段必须为数组');
  const normalizedPassages = (passages || []).map((passage, index) => {
    const text = String(passage?.text || '').trim();
    if (!text) throw new HttpError(400, `第 ${index + 1} 个课件片段内容不能为空`);
    return {
      chapter: String(passage.chapter || ''),
      title: String(passage.title || passage.chapter || ''),
      slide: Number(passage.slide) || 0,
      text,
      section: String(passage.section || ''),
      locator: String(passage.locator || ''),
      chapterCode: String(passage.chapterCode || passage.code || ''),
      chunkIndex: Number(passage.chunkIndex) || 0,
      quality: String(passage.quality || 'source'),
    };
  });
  const data = {
    title: String(title).trim(),
    source: String(source || ''),
    version: String(version || ''),
    sourceType: String(sourceType || 'courseware'),
    sourceKey: String(sourceKey || source || title).trim(),
  };
  const checksum = createHash('sha256').update(JSON.stringify({ ...data, passages: normalizedPassages })).digest('hex');
  const id = newId();
  await transaction(async () => {
    await run(`UPDATE knowledge_documents SET status = 'archived' WHERE tenant_id = ? AND course_id = ? AND source_type = ? AND source_key = ? AND status = 'active'`,
      user.tenantId, targetCourseId, data.sourceType, data.sourceKey);
    await run(`INSERT INTO knowledge_documents(id, tenant_id, course_id, title, source, version, status, checksum, source_type, source_key)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`, id, user.tenantId, targetCourseId,
    data.title, data.source, data.version, checksum, data.sourceType, data.sourceKey);
    for (let offset = 0; offset < normalizedPassages.length; offset += 100) {
      const batch = normalizedPassages.slice(offset, offset + 100);
      const values = batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(',');
      const params = batch.flatMap((passage) => [newId(), user.tenantId, id, passage.chapter, passage.title, passage.slide, passage.text, passage.section, passage.locator, passage.chapterCode, passage.chunkIndex, passage.quality]);
      await run(`INSERT INTO knowledge_passages(id, tenant_id, document_id, chapter, title, slide, text, section, locator, chapter_code, chunk_index, quality) VALUES ${values}`, ...params);
    }
    await run(`INSERT INTO audit_logs(id, tenant_id, user_id, action, entity, entity_id, detail_json)
      VALUES (?, ?, ?, 'import', 'knowledge_documents', ?, ?)`, newId(), user.tenantId, user.id, id,
      JSON.stringify({ title: data.title, version: data.version, passages: normalizedPassages.length }));
  });
  return {
    ...await get('SELECT * FROM knowledge_documents WHERE id = ? AND tenant_id = ?', id, user.tenantId),
    passages: await all('SELECT * FROM knowledge_passages WHERE document_id = ? ORDER BY chapter_code, slide, locator, id', id),
  };
}

export async function knowledgeGraph(user, { courseId = '' } = {}) {
  const notes = await listNotes(user, { courseId: courseId || undefined });
  const ids = new Set(notes.map((note) => note.id));
  const links = (await all('SELECT * FROM knowledge_links')).filter((link) => ids.has(link.source_id) && ids.has(link.target_id));
  const folders = [...new Set(notes.map((note) => note.folder))];
  const tags = [...new Set(notes.flatMap((note) => note.tags))];
  return { notes, links, folders, tags };
}
