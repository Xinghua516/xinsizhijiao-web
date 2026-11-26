import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { config } from '../server/config.mjs';
import { runCommand } from '../scripts/backup-postgres.mjs';
import { createFullBackup } from '../scripts/backup-full.mjs';
import { restoreFullBackup } from '../scripts/restore-full.mjs';
import { safeRelativePath, tarPath } from '../scripts/full-backup-common.mjs';

const silent = { log() {} };
const digest = (value) => createHash('sha256').update(value).digest('hex');

function useRoots(root) {
  const previous = Object.fromEntries(['knowledgeResourceRoot', 'knowledgeCatalogPath', 'knowledgeSearchIndexPath',
    'mediaLocalDir', 'uploadDir', 'objectStorageDriver'].map((key) => [key, config[key]]));
  config.knowledgeResourceRoot = path.join(root, 'knowledge');
  config.knowledgeCatalogPath = path.join(config.knowledgeResourceRoot, 'data/knowledge/public-catalog.json');
  config.knowledgeSearchIndexPath = path.join(config.knowledgeResourceRoot, 'data/knowledge/public-search-index.json');
  config.mediaLocalDir = path.join(root, 'media');
  config.uploadDir = path.join(root, 'uploads');
  config.objectStorageDriver = 'local';
  return () => Object.assign(config, previous);
}

async function write(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'xszj-full-backup-'));
  const restoreConfig = useRoots(root);
  t.after(async () => {
    restoreConfig();
    await fs.rm(root, { recursive: true, force: true });
  });
  const source = path.join(config.knowledgeResourceRoot, 'sources/course.txt');
  const sourceText = '知识原件完整备份内容';
  await write(source, sourceText);
  const catalog = {
    schemaVersion: 1, generation: 'generation-test', counts: { documents: 1, passages: 1 },
    documents: [{ id: 'doc-1', title: '测试课件', kind: 'courseware', status: 'published', sourceFile: 'sources/course.txt',
      sizeBytes: Buffer.byteLength(sourceText), checksumSha256: digest(sourceText), passageCount: 1, visibility: 'authenticated_all_users' }],
  };
  const index = { schemaVersion: 1, generation: 'generation-test', passages: [{ id: 'p-1', documentId: 'doc-1', text: '片段' }], chapters: [] };
  await write(config.knowledgeCatalogPath, JSON.stringify(catalog));
  await write(config.knowledgeSearchIndexPath, JSON.stringify(index));
  await write(path.join(config.mediaLocalDir, 'video.mp4'), 'media-content');
  await write(path.join(config.uploadDir, 'legacy.txt'), 'legacy-content');
  return root;
}

async function createArchive(t) {
  const root = await fixture(t);
  const backupDir = path.join(root, 'backups');
  const result = await createFullBackup({
    backupDir,
    now: () => new Date('2026-11-27T03:00:00.000Z'),
    logger: silent,
    query: async (sql) => sql.includes('schema_migrations') ? [{ version: '001' }, { version: '031' }] : [],
    backup: async ({ backupDir: target, now }) => {
      assert.equal(typeof now, 'function');
      assert.equal(now().toISOString(), '2026-11-27T03:00:00.000Z');
      const file = path.join(target, 'snapshot-with-timestamp.sql');
      await write(file, '-- test database snapshot\n');
      return { file, database: 'testdb', role: 'testrole' };
    },
    runCommand,
  });
  assert.equal(result.files, 5);
  assert.match(await fs.readFile(result.checksumFile, 'utf8'), /^[0-9a-f]{64}  /);
  return { root, ...result };
}

test('完整备份归档数据库、知识元数据、引用原件和本地媒体', async (t) => {
  const { root, file } = await createArchive(t);
  const extracted = path.join(root, 'inspect');
  await fs.mkdir(extracted);
  await runCommand('tar', ['--force-local', '-xzf', tarPath(file), '-C', tarPath(extracted)]);
  const manifest = JSON.parse(await fs.readFile(path.join(extracted, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.database.migrations, ['001', '031']);
  assert.equal(manifest.knowledge.generation, 'generation-test');
  assert.equal(manifest.objectStorage.included, true);
  assert.ok(manifest.files.some((entry) => entry.target === 'knowledge' && entry.relative === 'sources/course.txt'));
  assert.ok(manifest.files.some((entry) => entry.target === 'knowledgeCatalog'));
  assert.ok(manifest.files.some((entry) => entry.target === 'media'));
  assert.ok(manifest.files.some((entry) => entry.target === 'uploads'));
  assert.equal(await fs.readFile(path.join(extracted, 'database.sql'), 'utf8'), '-- test database snapshot\n');
});

test('完整恢复先校验归档与清单，再恢复文件并调用数据库恢复', async (t) => {
  const { root, file } = await createArchive(t);
  const targetRoot = path.join(root, 'restored');
  useRoots(targetRoot);
  let restoredDatabase = '';
  const result = await restoreFullBackup(['--yes', '--file', file], {
    logger: silent,
    runCommand,
    restoreDatabase: async (argv) => { restoredDatabase = argv.at(-1); return { ok: true }; },
  });
  assert.equal(result.files, 5);
  assert.ok(restoredDatabase.endsWith('database.sql'));
  assert.equal(await fs.readFile(path.join(config.knowledgeResourceRoot, 'sources/course.txt'), 'utf8'), '知识原件完整备份内容');
  assert.equal(await fs.readFile(path.join(config.mediaLocalDir, 'video.mp4'), 'utf8'), 'media-content');
  assert.equal(await fs.readFile(path.join(config.uploadDir, 'legacy.txt'), 'utf8'), 'legacy-content');
  assert.equal(JSON.parse(await fs.readFile(config.knowledgeCatalogPath, 'utf8')).generation, 'generation-test');
  assert.equal(JSON.parse(await fs.readFile(config.knowledgeSearchIndexPath, 'utf8')).generation, 'generation-test');

  let called = false;
  await assert.rejects(() => restoreFullBackup(['--yes', '--file', file], {
    logger: silent, runCommand, restoreDatabase: async () => { called = true; },
  }), /--replace-files/);
  assert.equal(called, false, '目标文件存在时必须在数据库恢复前拒绝');
});

test('完整恢复覆盖失败时回滚已替换文件', async (t) => {
  const { root, file } = await createArchive(t);
  const targetRoot = path.join(root, 'rollback-target');
  useRoots(targetRoot);
  const media = path.join(config.mediaLocalDir, 'video.mp4');
  await write(media, 'newer-local-content');
  await assert.rejects(() => restoreFullBackup(['--yes', '--file', file, '--replace-files'], {
    logger: silent,
    runCommand,
    restoreDatabase: async () => { throw new Error('database restore failed'); },
  }), /database restore failed/);
  assert.equal(await fs.readFile(media, 'utf8'), 'newer-local-content');
});

test('S3 完整备份必须提供外部对象快照清单', async (t) => {
  const root = await fixture(t);
  config.objectStorageDriver = 's3';
  await assert.rejects(() => createFullBackup({
    backupDir: path.join(root, 'backups'),
    now: () => new Date('2026-11-27T03:00:00.000Z'),
    logger: silent,
    query: async (sql) => sql.includes('schema_migrations') ? [{ version: '001' }] : [],
  }), /--s3-snapshot-manifest/);
});

test('完整恢复拒绝归档或路径校验失败', async (t) => {
  const { root, file, checksumFile } = await createArchive(t);
  const tampered = path.join(root, 'tampered.tar.gz');
  await fs.copyFile(file, tampered);
  await fs.copyFile(checksumFile, `${tampered}.sha256`);
  await fs.appendFile(tampered, 'tamper');
  await assert.rejects(() => restoreFullBackup(['--yes', '--file', tampered], { logger: silent, runCommand }), /SHA-256 校验失败/);
  for (const value of ['../escape', '/absolute', 'C:\\windows\\system.ini', 'a//b']) assert.throws(() => safeRelativePath(value), /安全的相对路径/);
});
