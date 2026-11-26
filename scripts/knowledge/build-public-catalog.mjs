import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config, projectRoot } from '../../server/config.mjs';

const sourcePath = path.join(projectRoot, 'data', 'knowledge', 'knowledge.json');
const catalogPath = config.knowledgeCatalogPath;
const indexPath = config.knowledgeSearchIndexPath;
const publicTypes = new Set(['courseware', 'textbook', 'syllabus']);
const source = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
const documents = source.documents.filter((item) => publicTypes.has(item.sourceType));
if (!documents.length) throw new Error('没有可发布的权威资源');
const allowedIds = new Set();
const rootReal = fs.realpathSync(config.knowledgeResourceRoot);
const catalogDocuments = documents.map((item) => {
  const relativePath = String(item.sourceFile || '').replaceAll('\\', '/');
  if (!relativePath || path.posix.isAbsolute(relativePath) || relativePath.split('/').includes('..')) {
    throw new Error(`资源路径无效：${relativePath}`);
  }
  const absolute = path.resolve(rootReal, ...relativePath.split('/'));
  const real = fs.realpathSync(absolute);
  if (real !== rootReal && !real.startsWith(rootReal + path.sep)) throw new Error(`资源路径越界：${relativePath}`);
  const stat = fs.statSync(real);
  if (!stat.isFile()) throw new Error(`资源不是普通文件：${relativePath}`);
  const checksum = createHash('sha256').update(fs.readFileSync(real)).digest('hex');
  if (!/^[a-f0-9]{64}$/.test(item.checksum || '') || checksum !== item.checksum) {
    throw new Error(`原件校验值与知识索引不一致：${relativePath}`);
  }
  allowedIds.add(item.id);
  return {
    id: item.id, title: item.title, kind: item.sourceType, version: checksum,
    checksumSha256: checksum, sourceFile: relativePath, mediaType: path.extname(real).toLowerCase(),
    sizeBytes: stat.size, passageCount: Number(item.passageCount || 0),
    visibility: 'authenticated_all_users', status: 'published',
  };
});
const passages = source.passages.filter((item) => allowedIds.has(item.documentId)).map((item) => ({
  id: item.id, documentId: item.documentId, sourceType: item.sourceType, ch: item.ch, code: item.code,
  title: item.title, chapter: item.chapter, section: item.section, slide: item.slide,
  locator: item.locator, chunkIndex: item.chunkIndex, quality: item.quality, text: item.text,
}));
if (passages.some((item) => !catalogDocuments.some((document) => document.id === item.documentId))) throw new Error('检索片段存在未登记的来源文档');
const generation = createHash('sha256').update(JSON.stringify(catalogDocuments.map(({ id, checksumSha256 }) => [id, checksumSha256]))).digest('hex');
const catalog = {
  schemaVersion: 1, generation, generatedAt: new Date().toISOString(),
  visibility: 'authenticated_all_users',
  policy: { publishedSourceTypes: [...publicTypes], excludedSourceTypes: source.documents.map((item) => item.sourceType).filter((type) => !publicTypes.has(type)).filter((type, index, list) => list.indexOf(type) === index) },
  counts: { documents: catalogDocuments.length, passages: passages.length },
  documents: catalogDocuments,
};
const index = {
  schemaVersion: 1, generation,
  meta: { chapters: source.meta.chapters, slides: catalogDocuments.filter((item) => item.kind === 'courseware').reduce((sum, item) => sum + Number(source.documents.find((doc) => doc.id === item.id)?.slideCount || 0), 0), documents: catalogDocuments.length, passages: passages.length, builder: source.meta.builder, scope: 'published_official_resources' },
  chapters: source.chapters.map(({ code, title, slideCount }) => ({ code, title, slideCount })),
  passages,
};
function atomicWrite(target, value) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = target + '.' + process.pid + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(value) + '\n', { flag: 'w' });
  fs.renameSync(temporary, target);
}
atomicWrite(catalogPath, catalog);
atomicWrite(indexPath, index);
console.log(`已生成公共知识目录：${catalog.documents.length} 个原件、${passages.length} 个检索片段；已排除未批准公开的学生问题/教学参考来源。`);