import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { config, projectRoot } from '../server/config.mjs';
import { publicKnowledgeLibrary, clearPublicKnowledgeCache } from '../server/services/kb-files.mjs';
import { knowledgeSearch, knowledgeTopics } from '../server/services/platform.mjs';

config.knowledgeResourceRoot = projectRoot;
clearPublicKnowledgeCache();

const sharedStudent = { id: 'student-from-another-tenant', tenantId: 'tenant-with-no-course-membership', roles: ['student'] };

test('已发布知识目录只索引可公开原件，且跨租户登录用户使用同一检索结果', async () => {
  const catalog = JSON.parse(fs.readFileSync(config.knowledgeCatalogPath, 'utf8'));
  const index = JSON.parse(fs.readFileSync(config.knowledgeSearchIndexPath, 'utf8'));
  assert.equal(catalog.generation, index.generation);
  assert.equal(catalog.visibility, 'authenticated_all_users');
  assert.deepEqual(new Set(catalog.documents.map((item) => item.kind)), new Set(['courseware', 'textbook', 'syllabus']));
  assert.ok(catalog.documents.every((item) => item.status === 'published' && item.checksumSha256.length === 64));
  assert.ok(index.passages.every((item) => catalog.documents.some((document) => document.id === item.documentId)));
  assert.ok(!index.passages.some((item) => ['question', 'teaching_reference'].includes(item.sourceType)));
  const library = publicKnowledgeLibrary();
  assert.equal(library.passages.length, catalog.counts.passages);
  assert.ok(catalog.documents.every((item) => fs.statSync(path.resolve(projectRoot, item.sourceFile)).size === item.sizeBytes));

  const hits = await knowledgeSearch(sharedStudent, '中国式现代化的本质要求', 5);
  assert.ok(hits.length > 0);
  assert.ok(hits.every((item) => ['courseware', 'textbook', 'syllabus'].includes(item.sourceType)));
  const topics = await knowledgeTopics(sharedStudent, 5);
  assert.ok(topics.length > 0);
});
