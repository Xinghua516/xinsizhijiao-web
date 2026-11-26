import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, projectRoot } from '../server/config.mjs';
import { all, withDatabaseContext } from '../server/db.mjs';
import { backupPostgres, runCommand } from './backup-postgres.mjs';
import {
  FULL_BACKUP_DATABASE, FULL_BACKUP_MANIFEST, resolveInside, safeRelativePath, sha256File, statFile, tarPath,
} from './full-backup-common.mjs';

function timestampName(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

async function walkFiles(root, target, prefix, entries) {
  let stat;
  try { stat = await fs.lstat(root); } catch (error) {
    if (error.code === 'ENOENT') return;
    throw new Error(`无法读取${target}目录：${error.message}`);
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`${target}目录不能是符号链接或非目录`);
  async function visit(directory) {
    const items = await fs.readdir(directory, { withFileTypes: true });
    for (const item of items.sort((a, b) => a.name.localeCompare(b.name))) {
      const source = path.join(directory, item.name);
      if (item.isSymbolicLink()) throw new Error(`${target}目录包含符号链接：${path.relative(root, source)}`);
      if (item.isDirectory()) { await visit(source); continue; }
      if (!item.isFile()) throw new Error(`${target}目录包含非普通文件：${path.relative(root, source)}`);
      const relative = safeRelativePath(path.relative(root, source).split(path.sep).join('/'), `${target}文件路径`);
      await addFile(entries, source, target, relative, prefix);
    }
  }
  await visit(root);
}

async function addFile(entries, source, target, relative, prefix = 'files') {
  const archivePath = target === 'knowledgeCatalog' || target === 'knowledgeIndex'
    ? `${prefix}/${target}.json`
    : `${prefix}/${target}/${relative}`;
  if (entries.some((entry) => entry.archivePath === archivePath)) return;
  const stat = await statFile(source, archivePath);
  entries.push({ archivePath, target, relative, sourcePath: source, sizeBytes: stat.size, sha256: await sha256File(source) });
}

async function collectKnowledge(entries) {
  const root = path.resolve(config.knowledgeResourceRoot);
  const rootStat = await fs.lstat(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('知识资源根不能是符号链接或非目录');
  const catalogPath = path.resolve(config.knowledgeCatalogPath);
  const indexPath = path.resolve(config.knowledgeSearchIndexPath);
  const catalog = JSON.parse(await fs.readFile(catalogPath, 'utf8'));
  const index = JSON.parse(await fs.readFile(indexPath, 'utf8'));
  if (!Array.isArray(catalog.documents) || !Array.isArray(index.passages)
    || !catalog.generation || catalog.generation !== index.generation) {
    throw new Error('知识目录与索引结构或 generation 不一致');
  }
  await addFile(entries, catalogPath, 'knowledgeCatalog', '', 'metadata');
  await addFile(entries, indexPath, 'knowledgeIndex', '', 'metadata');
  for (const document of catalog.documents) {
    if (!document || typeof document.sourceFile !== 'string' || !/^[0-9a-f]{64}$/.test(document.checksumSha256 || '')) {
      throw new Error('知识目录包含无效文档条目');
    }
    const relative = safeRelativePath(document.sourceFile, '知识原件路径');
    const source = resolveInside(root, relative, '知识原件路径');
    await assertNoSymlink(root, source);
    const stat = await statFile(source, `知识原件 ${document.id}`);
    if (stat.size !== Number(document.sizeBytes) || await sha256File(source) !== document.checksumSha256) {
      throw new Error(`知识原件校验失败：${document.id}`);
    }
    await addFile(entries, source, 'knowledge', relative);
  }
  return { generation: catalog.generation, documents: catalog.documents.length, passages: index.passages.length };
}

async function assertNoSymlink(root, target) {
  let current = path.resolve(root);
  const relative = path.relative(path.resolve(root), path.resolve(target));
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) throw new Error('知识原件路径包含符号链接');
      if (current !== path.resolve(target) && !stat.isDirectory()) throw new Error('知识原件路径包含非目录组件');
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error(`知识原件路径缺失：${relative}`);
      throw error;
    }
  }
}

async function collectExternalSnapshot(snapshotFile, query) {
  if (!snapshotFile) throw new Error('生产 S3 完整备份必须提供 --s3-snapshot-manifest，确认外部对象已单独快照');
  const snapshot = JSON.parse(await fs.readFile(path.resolve(snapshotFile), 'utf8'));
  if (!snapshot || typeof snapshot.bucket !== 'string' || !snapshot.bucket || typeof snapshot.createdAt !== 'string'
    || !Array.isArray(snapshot.objects)) throw new Error('S3 快照清单格式无效');
  const objects = new Map();
  for (const object of snapshot.objects) {
    if (!object || typeof object.key !== 'string' || !object.key || objects.has(object.key)
      || !Number.isSafeInteger(Number(object.sizeBytes)) || Number(object.sizeBytes) < 0
      || (object.sha256 && !/^[0-9a-f]{64}$/.test(object.sha256))) throw new Error('S3 快照清单对象无效');
    objects.set(object.key, object);
  }
  const rows = await query("SELECT storage_key, size, checksum_sha256 FROM files WHERE storage_backend = 's3' AND status = 'ready'");
  for (const row of rows) {
    const object = objects.get(row.storage_key);
    if (!object) throw new Error(`S3 快照缺少数据库引用对象：${row.storage_key}`);
    if (Number(object.sizeBytes) !== Number(row.size)) throw new Error(`S3 快照对象大小不一致：${row.storage_key}`);
    if (row.checksum_sha256 && object.sha256 && row.checksum_sha256 !== object.sha256) throw new Error(`S3 快照对象校验值不一致：${row.storage_key}`);
  }
  return { driver: 's3', bucket: snapshot.bucket, createdAt: snapshot.createdAt, objectCount: objects.size, snapshot };
}

export async function createFullBackup({ snapshotFile = '', ...dependencies } = {}) {
  const query = dependencies.query || ((sql, params = []) =>
    withDatabaseContext({ bypassRls: true }, () => all(sql, ...params)));
  const backup = dependencies.backup || backupPostgres;
  const execute = dependencies.runCommand || runCommand;
  const logger = dependencies.logger || console;
  const backupDir = dependencies.backupDir || path.join(projectRoot, 'backups');
  await fs.mkdir(backupDir, { recursive: true, mode: 0o700 });
  const date = dependencies.now ? dependencies.now() : new Date();
  const name = timestampName(date);
  const archive = path.join(backupDir, `${name}-full.tar.gz`);
  const checksumFile = `${archive}.sha256`;
  const staging = await fs.mkdtemp(path.join(backupDir, `.full-${name}-`));
  let archiveCreated = false;
  try {
    for (const target of [archive, checksumFile]) {
      try { await fs.access(target); throw new Error(`备份文件已存在：${target}`); } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    const migrations = (await query('SELECT version FROM schema_migrations ORDER BY version')).map((row) => String(row.version));
    const entries = [];
    const knowledge = await collectKnowledge(entries);
    let objectStorage = { driver: 'local', included: true };
    if (config.objectStorageDriver === 'local') {
      await walkFiles(path.resolve(config.mediaLocalDir), 'media', 'files', entries);
      await walkFiles(path.resolve(config.uploadDir), 'uploads', 'files', entries);
    } else if (config.objectStorageDriver === 's3') {
      objectStorage = { ...await collectExternalSnapshot(snapshotFile, query), included: false };
    } else throw new Error('不支持的对象存储驱动');

    const databaseBackup = await backup({ backupDir: staging, now: () => date, logger });
    const databaseFile = path.join(staging, FULL_BACKUP_DATABASE);
    if (path.resolve(databaseBackup.file) !== path.resolve(databaseFile)) await fs.rename(databaseBackup.file, databaseFile);
    const databaseStat = await statFile(databaseFile, '数据库备份');
    const manifest = {
      schemaVersion: 1,
      createdAt: date.toISOString(),
      database: {
        name: databaseBackup.database,
        role: databaseBackup.role,
        migrations,
        archivePath: FULL_BACKUP_DATABASE,
        sizeBytes: databaseStat.size,
        sha256: await sha256File(databaseFile),
      },
      knowledge,
      objectStorage,
      files: [],
    };
    for (const entry of entries) {
      const destination = path.join(staging, ...entry.archivePath.split('/'));
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.copyFile(entry.sourcePath, destination);
      const copied = await statFile(destination, entry.archivePath);
      if (copied.size !== entry.sizeBytes || await sha256File(destination) !== entry.sha256) throw new Error(`归档文件校验失败：${entry.archivePath}`);
      const { sourcePath, ...item } = entry;
      manifest.files.push(item);
    }
    await fs.writeFile(path.join(staging, FULL_BACKUP_MANIFEST), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    const placeholder = await fs.open(archive, 'wx', 0o600);
    await placeholder.close();
    try {
      await execute('tar', ['--force-local', '-czf', tarPath(archive), '-C', tarPath(staging), '.']);
      await execute('tar', ['--force-local', '-tzf', tarPath(archive)]);
      archiveCreated = true;
    } catch (error) {
      await fs.rm(archive, { force: true }).catch(() => {});
      throw error;
    }
    const digest = await sha256File(archive);
    await fs.writeFile(checksumFile, `${digest}  ${path.basename(archive)}\n`, { flag: 'wx', mode: 0o600 });
    const stat = await fs.stat(archive);
    logger.log(`完整备份完成：${archive}（${stat.size} 字节，${manifest.files.length} 个文件，SHA-256 ${digest}）`);
    return { file: archive, checksumFile, sha256: digest, bytes: stat.size, files: manifest.files.length, database: databaseBackup.database, objectStorage };
  } catch (error) {
    if (archiveCreated) {
      await fs.rm(archive, { force: true }).catch(() => {});
      await fs.rm(checksumFile, { force: true }).catch(() => {});
    }
    throw error;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let snapshotFile = '';
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--s3-snapshot-manifest') {
      if (snapshotFile || !args[index + 1] || args[index + 1].startsWith('--')) throw new Error('--s3-snapshot-manifest 后必须提供文件路径');
      snapshotFile = args[++index];
    } else if (args[index].startsWith('--s3-snapshot-manifest=')) snapshotFile = args[index].split('=')[1];
    else throw new Error(`不支持的参数：${args[index]}`);
  }
  createFullBackup({ snapshotFile }).catch((error) => {
    console.error(`完整备份失败：${error.message}`);
    process.exitCode = 1;
  });
}
