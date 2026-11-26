import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { config } from '../server/config.mjs';
import {
  getPublishedKnowledgeResource, getPublishedKnowledgeResourceFile, listKnowledgeResources,
} from '../server/services/knowledge-resources.mjs';
import {
  clearPublicKnowledgeCache, publicKnowledgeLibrary, publicKnowledgePayload,
  publishedKnowledgePassage,
} from '../server/services/kb-files.mjs';

const adminA = { id: 'security-admin-a', tenantId: 'tenant-a', accountType: 'admin' };
const adminB = { id: 'security-admin-b', tenantId: 'tenant-b', accountType: 'admin' };
const studentA = { id: 'security-student-a', tenantId: 'tenant-a', accountType: 'student' };
const studentB = { id: 'security-student-b', tenantId: 'tenant-b', accountType: 'student' };
const internalDocumentFields = [
  'tenantId', 'sourceFile', 'sourceFileId', 'sourceStorageBackend', 'storageKey',
  'checksumSha256', 'internalNote',
];
const internalPassageFields = [
  'tenantId', 'sourceFile', 'sourceFileId', 'sourceStorageBackend', 'storageKey',
  'sourceChecksum', 'checksumSha256', 'internalNote',
];

function checksum(value) {
  return createHash('sha256').update(value).digest('hex');
}

test('知识资源管理清单隔离与公开 DTO 白名单', async (t) => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'xszj-knowledge-security-'));
  const root = fs.realpathSync(temporary);
  const originalConfig = {
    knowledgeResourceRoot: config.knowledgeResourceRoot,
    knowledgeCatalogPath: config.knowledgeCatalogPath,
    knowledgeSearchIndexPath: config.knowledgeSearchIndexPath,
  };
  config.knowledgeResourceRoot = root;
  config.knowledgeCatalogPath = path.join(root, 'knowledge', 'catalog.json');
  config.knowledgeSearchIndexPath = path.join(root, 'knowledge', 'index.json');
  clearPublicKnowledgeCache();
  t.after(() => {
    Object.assign(config, originalConfig);
    clearPublicKnowledgeCache();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const timestamp = '2026-11-26T00:00:00.000Z';
  const definitions = [
    { id: 'tenant-a-draft', tenantId: 'tenant-a', status: 'draft', title: '甲租户草稿' },
    { id: 'tenant-b-draft', tenantId: 'tenant-b', status: 'draft', title: '乙租户草稿' },
    { id: 'tenant-a-published', tenantId: 'tenant-a', status: 'published', title: '甲租户已发布资源' },
    { id: 'official-published', status: 'published', title: '官方兼容资源' },
  ];
  const documents = definitions.map((definition) => {
    const content = `isolated source: ${definition.id}\n`;
    const sourceFile = `sources/${definition.id}.txt`;
    fs.mkdirSync(path.dirname(path.join(root, sourceFile)), { recursive: true });
    fs.writeFileSync(path.join(root, sourceFile), content);
    return {
      id: definition.id,
      ...(definition.tenantId === undefined ? {} : { tenantId: definition.tenantId }),
      title: definition.title,
      kind: 'textbook',
      version: '2026',
      checksumSha256: checksum(content),
      sourceFile,
      mediaType: 'text/plain',
      sizeBytes: Buffer.byteLength(content),
      passageCount: 1,
      visibility: 'authenticated_all_users',
      status: definition.status,
      createdAt: timestamp,
      updatedAt: timestamp,
      ...(definition.status === 'published' ? { publishedAt: timestamp } : {}),
      sourceFileId: `upload-${definition.id}`,
      sourceStorageBackend: 's3',
      storageKey: `private/${definition.id}`,
      internalNote: 'catalog-only metadata',
    };
  });
  const passages = documents.map((document) => ({
    id: `${document.id}-passage`,
    documentId: document.id,
    sourceType: document.kind,
    ch: 1,
    code: `CH-${document.id}`,
    title: `${document.title}片段`,
    chapter: '隔离测试章节',
    section: '公开边界',
    slide: 1,
    locator: '第 1 页',
    chunkIndex: 0,
    quality: 'imported',
    text: `${document.title}正文`,
    tenantId: document.tenantId,
    sourceFile: document.sourceFile,
    sourceFileId: document.sourceFileId,
    sourceStorageBackend: document.sourceStorageBackend,
    storageKey: document.storageKey,
    sourceChecksum: document.checksumSha256,
    checksumSha256: document.checksumSha256,
    internalNote: 'index-only metadata',
  }));
  const generation = checksum(JSON.stringify({ documents, passages }));
  const catalog = {
    schemaVersion: 1,
    generation,
    generatedAt: timestamp,
    visibility: 'authenticated_all_users',
    policy: { publishedSourceTypes: ['textbook'], excludedSourceTypes: [] },
    counts: { documents: 2, passages: 2 },
    documents,
  };
  const index = {
    schemaVersion: 1,
    generation,
    meta: { chapters: 2, slides: 2, documents: 2, passages: 2, scope: 'published_official_resources' },
    chapters: [
      { code: 'CH-tenant-a-published', title: '甲租户公开章节', slideCount: 1 },
      { code: 'CH-official-published', title: '官方公开章节', slideCount: 1 },
    ],
    passages,
  };
  fs.mkdirSync(path.dirname(config.knowledgeCatalogPath), { recursive: true });
  fs.writeFileSync(config.knowledgeCatalogPath, JSON.stringify(catalog));
  fs.writeFileSync(config.knowledgeSearchIndexPath, JSON.stringify(index));
  clearPublicKnowledgeCache();

  await t.test('两租户管理清单只包含本人资源和无租户标记的官方资源', async () => {
    const listA = await listKnowledgeResources(adminA);
    const listB = await listKnowledgeResources(adminB);
    assert.deepEqual(new Set(listA.items.map((item) => item.id)), new Set([
      'tenant-a-draft', 'tenant-a-published', 'official-published',
    ]));
    assert.deepEqual(new Set(listB.items.map((item) => item.id)), new Set([
      'tenant-b-draft', 'official-published',
    ]));
    assert.equal(listA.items.some((item) => item.id === 'tenant-b-draft'), false);
    assert.equal(listB.items.some((item) => item.id === 'tenant-a-draft'), false);
    assert.deepEqual((await listKnowledgeResources(adminA, 'draft')).items.map((item) => item.id), ['tenant-a-draft']);
    assert.deepEqual((await listKnowledgeResources(adminB, 'draft')).items.map((item) => item.id), ['tenant-b-draft']);
    assert.equal(Object.hasOwn(listA.items.find((item) => item.id === 'official-published'), 'tenantId'), false);
  });

  await t.test('已发布资源跨租户可读，草稿始终不可读', () => {
    for (const user of [studentA, studentB]) {
      assert.equal(getPublishedKnowledgeResource(user, 'tenant-a-published')?.id, 'tenant-a-published');
      assert.equal(getPublishedKnowledgeResource(user, 'official-published')?.id, 'official-published');
      assert.equal(getPublishedKnowledgeResource(user, 'tenant-a-draft'), null);
      assert.equal(getPublishedKnowledgeResource(user, 'tenant-b-draft'), null);
      assert.equal(publishedKnowledgePassage('tenant-a-draft-passage'), null);
      assert.equal(publishedKnowledgePassage('tenant-b-draft-passage'), null);
      assert.equal(publishedKnowledgePassage('tenant-a-published-passage')?.documentId, 'tenant-a-published');
      assert.equal(getPublishedKnowledgeResourceFile(user, 'tenant-a-published').document.id, 'tenant-a-published');
      assert.throws(() => getPublishedKnowledgeResourceFile(user, 'tenant-a-draft'), (error) => error.code === 'KNOWLEDGE_RESOURCE_NOT_FOUND');
    }
    const library = publicKnowledgeLibrary();
    assert.deepEqual(new Set(library.documents.keys()), new Set(['tenant-a-published', 'official-published']));
    assert.deepEqual(new Set(publicKnowledgePayload().passages.map((item) => item.documentId)), new Set([
      'tenant-a-published', 'official-published',
    ]));
  });

  await t.test('公开 document DTO 仅包含白名单字段', () => {
    const expectedFields = [
      'id', 'title', 'kind', 'version', 'mediaType', 'sizeBytes', 'passageCount',
      'visibility', 'status', 'createdAt', 'updatedAt', 'publishedAt',
    ].sort();
    for (const document of [
      getPublishedKnowledgeResource(studentB, 'tenant-a-published'),
      publicKnowledgeLibrary().documents.get('tenant-a-published'),
    ]) {
      assert.deepEqual(Object.keys(document).sort(), expectedFields);
      for (const field of internalDocumentFields) assert.equal(Object.hasOwn(document, field), false, field);
    }
  });

  await t.test('公开 passage DTO 仅包含白名单字段', () => {
    const expectedFields = [
      'id', 'documentId', 'sourceType', 'ch', 'code', 'title', 'chapter', 'section',
      'slide', 'locator', 'chunkIndex', 'quality', 'text', 'documentTitle',
      'documentVersion', 'resourceDownloadUrl',
    ].sort();
    for (const passage of [
      publishedKnowledgePassage('tenant-a-published-passage'),
      publicKnowledgePayload().passages.find((item) => item.id === 'tenant-a-published-passage'),
    ]) {
      assert.deepEqual(Object.keys(passage).sort(), expectedFields);
      for (const field of internalPassageFields) assert.equal(Object.hasOwn(passage, field), false, field);
    }
  });
});
