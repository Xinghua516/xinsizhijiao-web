import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, projectRoot } from '../server/config.mjs';
import { runCommand } from './backup-postgres.mjs';
import { restorePostgres } from './restore-postgres.mjs';
import {
  FULL_BACKUP_DATABASE, FULL_BACKUP_MANIFEST, assertNoSymlinkComponents, parseFullRestoreArguments,
  resolveInside, safeRelativePath, sha256File, statFile, tarPath, validateFullBackupManifest,
} from './full-backup-common.mjs';

async function inspectArchive(archive, execute) {
  const namesOutput = String(await execute('tar', ['--force-local', '-tzf', tarPath(archive)])).split(/\r?\n/).filter(Boolean);
  const verboseOutput = String(await execute('tar', ['--force-local', '-tvzf', tarPath(archive)])).split(/\r?\n/).filter(Boolean);
  if (namesOutput.length !== verboseOutput.length) throw new Error('归档列表与详细列表数量不一致');
  const names = new Set();
  for (let index = 0; index < namesOutput.length; index += 1) {
    const raw = namesOutput[index];
    const name = raw.replace(/^\.\//, '').replace(/\/$/, '');
    if (!name) continue;
    if (name.includes('\n') || name.includes('\r')) throw new Error('归档包含非法文件名');
    safeRelativePath(name, '归档路径');
    if (names.has(name)) throw new Error(`归档包含重复路径：${name}`);
    names.add(name);
    const type = verboseOutput[index][0];
    if (type !== '-' && type !== 'd') throw new Error(`归档包含不允许的文件类型：${name}`);
  }
  return names;
}

function destinationFor(entry) {
  if (entry.target === 'knowledgeCatalog') return { root: path.dirname(path.resolve(config.knowledgeCatalogPath)), destination: path.resolve(config.knowledgeCatalogPath) };
  if (entry.target === 'knowledgeIndex') return { root: path.dirname(path.resolve(config.knowledgeSearchIndexPath)), destination: path.resolve(config.knowledgeSearchIndexPath) };
  const roots = {
    media: path.resolve(config.mediaLocalDir),
    uploads: path.resolve(config.uploadDir),
    knowledge: path.resolve(config.knowledgeResourceRoot),
  };
  const root = roots[entry.target];
  return { root, destination: resolveInside(root, entry.relative, '恢复路径') };
}

async function ensureDirectoryRoot(root) {
  const resolved = path.resolve(root);
  try {
    const stat = await fs.lstat(resolved);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`恢复根目录无效：${resolved}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await fs.mkdir(resolved, { recursive: true });
  }
  return resolved;
}

async function verifySidecar(archive) {
  const sidecar = `${archive}.sha256`;
  let content;
  try { content = await fs.readFile(sidecar, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') throw new Error('完整备份缺少 .sha256 校验文件');
    throw error;
  }
  const expected = content.trim().split(/\s+/)[0];
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('SHA-256 校验文件格式无效');
  const actual = await sha256File(archive);
  if (actual !== expected) throw new Error('完整备份归档 SHA-256 校验失败');
}

async function rollbackFiles(applied, rollbackDir) {
  for (const item of [...applied].reverse()) {
    await fs.rm(item.destination, { force: true }).catch(() => {});
    if (item.backup) await fs.rename(item.backup, item.destination).catch(() => {});
  }
  await fs.rm(rollbackDir, { recursive: true, force: true }).catch(() => {});
}

export async function restoreFullBackup(argv = process.argv.slice(2), dependencies = {}) {
  const options = parseFullRestoreArguments(argv);
  const execute = dependencies.runCommand || runCommand;
  const restoreDatabase = dependencies.restoreDatabase || restorePostgres;
  const logger = dependencies.logger || console;
  const archiveStat = await statFile(options.file, '完整备份归档');
  if (!archiveStat.size) throw new Error('完整备份归档为空');
  await verifySidecar(options.file);
  const names = await inspectArchive(options.file, execute);
  for (const required of [FULL_BACKUP_MANIFEST, FULL_BACKUP_DATABASE]) {
    if (!names.has(required)) throw new Error(`完整备份缺少 ${required}`);
  }
  if (config.objectStorageDriver === 's3' && !options.externalReady) {
    throw new Error('当前使用 S3；请先恢复外部对象快照，再用 --external-objects-ready 确认');
  }

  const temp = await fs.mkdtemp(path.join(path.dirname(options.file), '.full-restore-'));
  const rollbackDir = await fs.mkdtemp(path.join(path.dirname(options.file), '.full-rollback-'));
  const applied = [];
  try {
    await execute('tar', ['--force-local', '-xzf', tarPath(options.file), '-C', tarPath(temp)]);
    const manifest = validateFullBackupManifest(JSON.parse(await fs.readFile(path.join(temp, FULL_BACKUP_MANIFEST), 'utf8')));
    if (manifest.objectStorage?.driver === 's3' && !options.externalReady) throw new Error('备份包含 S3 外部对象引用，需先恢复快照并添加 --external-objects-ready');
    const databaseFile = path.join(temp, FULL_BACKUP_DATABASE);
    const databaseStat = await statFile(databaseFile, '数据库备份');
    if (databaseStat.size !== manifest.database.sizeBytes || await sha256File(databaseFile) !== manifest.database.sha256) {
      throw new Error('数据库备份文件校验失败');
    }

    const plans = [];
    for (const entry of manifest.files) {
      if (!names.has(entry.archivePath)) throw new Error(`归档缺少清单文件：${entry.archivePath}`);
      const source = resolveInside(temp, entry.archivePath, '归档文件');
      const sourceStat = await statFile(source, entry.archivePath);
      if (sourceStat.size !== entry.sizeBytes || await sha256File(source) !== entry.sha256) throw new Error(`归档文件校验失败：${entry.archivePath}`);
      const target = destinationFor(entry);
      await ensureDirectoryRoot(target.root);
      await assertNoSymlinkComponents(target.root, target.destination);
      let existing = null;
      try { existing = await fs.lstat(target.destination); } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (existing) {
        if (existing.isSymbolicLink() || !existing.isFile()) throw new Error(`恢复目标不是普通文件：${target.destination}`);
        if (!options.replaceFiles) throw new Error(`恢复目标已存在：${target.destination}；如需覆盖请显式添加 --replace-files`);
      }
      plans.push({ ...entry, ...target, source, existing });
    }

    for (let index = 0; index < plans.length; index += 1) {
      const plan = plans[index];
      await fs.mkdir(path.dirname(plan.destination), { recursive: true });
      let backup = '';
      if (plan.existing) {
        backup = path.join(rollbackDir, String(index));
        await fs.rename(plan.destination, backup);
      }
      const temporary = `${plan.destination}.${process.pid}.restore`;
      try {
        await fs.copyFile(plan.source, temporary);
        await fs.rename(temporary, plan.destination);
      } catch (error) {
        await fs.rm(temporary, { force: true }).catch(() => {});
        if (backup) await fs.rename(backup, plan.destination).catch(() => {});
        throw error;
      }
      applied.push({ destination: plan.destination, backup });
    }

    try {
      await restoreDatabase(['--yes', '--file', databaseFile]);
    } catch (error) {
      await rollbackFiles(applied, rollbackDir);
      applied.length = 0;
      throw error;
    }
    await fs.rm(rollbackDir, { recursive: true, force: true }).catch(() => {});
    applied.length = 0;
    logger.log(`完整恢复完成：${options.file}；数据库 ${manifest.database.name}，文件 ${plans.length} 个。`);
    return { file: options.file, database: manifest.database.name, files: plans.length, migrations: manifest.database.migrations };
  } finally {
    if (applied.length) await rollbackFiles(applied, rollbackDir).catch(() => {});
    await fs.rm(temp, { recursive: true, force: true });
    await fs.rm(rollbackDir, { recursive: true, force: true }).catch(() => {});
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  restoreFullBackup().catch((error) => {
    console.error(`完整恢复失败：${error.message}`);
    process.exitCode = 1;
  });
}
