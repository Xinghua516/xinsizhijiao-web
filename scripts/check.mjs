import { spawnSync } from 'node:child_process';
import { readFile, access } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectRoot, renderKnowledge, renderRealData } from './generate-runtime.mjs';
import { checkContainerDelivery } from './check-container.mjs';

const failures = [];

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

const javaScriptFiles = [
  'public/assets/app.js',
  'public/assets/app.data.js',
  'public/assets/app.teacher.js',
  'public/assets/app.student.js',
  'public/assets/app.knowledge.js',
  'public/assets/app.admin.js',
  'public/assets/app.graph.js',
  'public/assets/app.learning.js',
  'public/assets/app.learning.study.js',
  'public/assets/app.learning.fieldwork.js',
  'public/assets/app.daily.js',
  'public/assets/app.notifications.js',
  'public/assets/cloud.js',
  'prototype/assets/app.js',
  'server/index.mjs',
  'server/config.mjs',
  'server/db.mjs',
  'server/auth.mjs',
  'server/seed.mjs',
  'server/services/authorization.mjs',
  'server/services/admin.mjs',
  'server/services/platform.mjs',
  'server/services/ai.mjs',
  'server/services/crud.mjs',
  'server/services/jobs.mjs',
  'server/services/knowledge.mjs',
  'server/services/knowledge-resources.mjs',
  'server/services/notifications.mjs',
  'server/services/news-reads.mjs',
  'server/services/security-headers.mjs',
  'server/services/storage-quota.mjs',
  'server/services/kb-files.mjs',
  'server/services/ops.mjs',
  'server/services/mail.mjs',
  'server/services/object-storage.mjs',
  'server/services/files.mjs',
  'server/services/fieldwork.mjs',
  'server/services/preclass.mjs',
  'server/services/remedial.mjs',
  'server/services/learning-status.mjs',
  'server/services/exam-scores.mjs',
  'tests/backend.test.mjs',
  'tests/full-backup.test.mjs',
  'tests/rls-context.test.mjs',
  'tests/news.test.mjs',
  'scripts/news/fetch.mjs',
  'scripts/serve.mjs',
  'scripts/build.mjs',
  'scripts/check.mjs',
  'scripts/check-container.mjs',
  'scripts/db.mjs',
  'scripts/db-preflight.mjs',
  'scripts/rls.mjs',
  'scripts/smoke-postgres.mjs',
  'scripts/backup-postgres.mjs',
  'scripts/backup-full.mjs',
  'scripts/restore-postgres.mjs',
  'scripts/restore-full.mjs',
  'scripts/full-backup-common.mjs',
  'scripts/load-test.mjs',
  'scripts/benchmark-postgres.mjs',
  'scripts/generate-runtime.mjs',
  'scripts/data/import-teaching-records.mjs',
  'scripts/knowledge/office.mjs',
  'scripts/knowledge/build-kb.mjs',
  'scripts/knowledge/build-public-catalog.mjs',
];

for (const file of javaScriptFiles) {
  const result = spawnSync(process.execPath, ['--check', resolve(projectRoot, file)], { encoding: 'utf8' });
  if (result.status !== 0) failures.push(`${file}：${result.stderr.trim()}`);
}

failures.push(...await checkContainerDelivery());

try {
  const ci = await readFile(resolve(projectRoot, '.github/workflows/ci.yml'), 'utf8');
  for (const token of ['postgres:18', 'node-version: 22', 'npm ci', 'npm run check', 'npm test', 'npm run build',
    'docker/build-push-action@v6', 'push: false', 'permissions:\n  contents: read']) {
    if (!ci.includes(token)) failures.push(`CI 工作流缺少 ${token}`);
  }
} catch (error) {
  failures.push(`.github/workflows/ci.yml：${error.message}`);
}

const dataFiles = ['data/teaching/students.json', 'data/teaching/attendance.json', 'data/teaching/import-report.json', 'data/knowledge/knowledge.json', 'data/knowledge/build-report.json'];
const data = {};
for (const file of dataFiles) {
  try {
    data[file] = JSON.parse(await readFile(resolve(projectRoot, file), 'utf8'));
  } catch (error) {
    failures.push(`${file}：${error.message}`);
  }
}

const generatedFiles = [
  ['data/generated/realdata.js', renderRealData(data[dataFiles[0]], data[dataFiles[1]])],
  ['data/generated/knowledge.js', renderKnowledge(data[dataFiles[3]])],
];
for (const [file, expected] of generatedFiles) {
  if (!data[dataFiles[0]] || !data[dataFiles[3]]) continue;
  const actual = await readFile(resolve(projectRoot, file), 'utf8');
  if (actual !== expected) failures.push(`${file}：与 data/ 源数据不一致，请运行 npm run data:build`);
}

const knowledge = data['data/knowledge/knowledge.json'];
const buildReport = data['data/knowledge/build-report.json'];
const teachingImportReport = data['data/teaching/import-report.json'];
if (teachingImportReport) {
  const statusTotal = Object.values(teachingImportReport.statusCounts || {}).reduce((sum, count) => sum + Number(count), 0);
  if (statusTotal !== teachingImportReport.attendanceRecords) failures.push('import-report.json：考勤状态统计不一致');
  if (teachingImportReport.classAttendanceRows < teachingImportReport.sourceSessions) failures.push('import-report.json：班级考勤汇总数量不足');
}
if (knowledge) {
  const documentIds = new Set((knowledge.documents || []).map((document) => document.id));
  const passageIds = new Set();
  if (knowledge.meta?.builder !== 'node-office-v2') failures.push('knowledge.json：不是最新 Node.js 构建产物');
  if (knowledge.meta?.passages !== knowledge.passages?.length) failures.push('knowledge.json：片段统计不一致');
  if (knowledge.meta?.slides !== knowledge.chapters?.reduce((sum, chapter) => sum + chapter.slideCount, 0)) failures.push('knowledge.json：课件页数统计不一致');
  if ((knowledge.documents || []).length < 35) failures.push('knowledge.json：课程来源文档不足');
  for (const passage of knowledge.passages || []) {
    if (passageIds.has(passage.id)) failures.push(`knowledge.json：片段 ID 重复 ${passage.id}`);
    passageIds.add(passage.id);
    if (!documentIds.has(passage.documentId)) failures.push(`knowledge.json：片段缺少来源文档 ${passage.id}`);
    if (!passage.locator || !passage.text || !passage.sourceType) failures.push(`knowledge.json：片段溯源字段不完整 ${passage.id}`);
    if (passage.sourceType === 'teaching_reference' && /\b\d{11,12}\b/.test(passage.text)) failures.push(`knowledge.json：教学参考仍包含疑似学号 ${passage.id}`);
  }
  for (const document of knowledge.documents || []) {
    const count = (knowledge.passages || []).filter((passage) => passage.documentId === document.id).length;
    if (count !== document.passageCount) failures.push(`knowledge.json：文档片段统计不一致 ${document.id}`);
  }
}
if (buildReport && knowledge && JSON.stringify(buildReport.totals) !== JSON.stringify(knowledge.meta)) failures.push('build-report.json：与知识库统计不一致');

for (const html of ['public/index.html', 'prototype/index.html']) {
  const content = await readFile(resolve(projectRoot, html), 'utf8');
  const refs = [...content.matchAll(/(?:src|href)=["']([^"']+)["']/g)].map((match) => match[1]);
  for (const ref of refs) {
    if (/^(?:https?:)?\/\//.test(ref) || ref.startsWith('data:') || ref.startsWith('#')) continue;
    const target = resolve(projectRoot, html, '..', ref.split(/[?#]/)[0]);
    if (!(await exists(target))) failures.push(`${html}：资源不存在 ${ref}`);
  }
}

const markdownFiles = ['README.md', 'docs/项目结构与功能完成度审查.md', 'docs/评审体验说明.md', 'docs/原型演示说明.md'];
for (const markdown of markdownFiles) {
  const content = await readFile(resolve(projectRoot, markdown), 'utf8');
  const refs = [...content.matchAll(/\[[^\]]*\]\((<[^>]+>|[^)\s]+)(?:\s+["'][^"']*["'])?\)/g)].map((match) => match[1]);
  for (const ref of refs) {
    const clean = ref.startsWith('<') ? ref.slice(1, -1) : ref;
    if (/^(?:https?:|mailto:)/.test(clean) || clean.startsWith('#')) continue;
    const path = clean.split('#')[0];
    if (!path) continue;
    const target = resolve(projectRoot, dirname(markdown), decodeURIComponent(path));
    if (!(await exists(target))) {
      failures.push(`${markdown}：链接不存在 ${clean}`);
      continue;
    }
    const lineMatch = clean.match(/#L(\d+)$/);
    if (lineMatch) {
      const lines = (await readFile(target, 'utf8')).split(/\r?\n/).length;
      if (Number(lineMatch[1]) > lines) failures.push(`${markdown}：行号超出文件范围 ${clean}`);
    }
  }
}

if (failures.length) {
  console.error(`检查失败（${failures.length} 项）：\n${failures.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log(`检查通过：${javaScriptFiles.length} 个 JavaScript 文件、${dataFiles.length} 个 JSON 文件、运行资源、静态资源及 ${markdownFiles.length} 个文档链接。`);
}
