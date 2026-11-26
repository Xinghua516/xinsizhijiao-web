import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const FULL_BACKUP_MANIFEST = 'manifest.json';
export const FULL_BACKUP_DATABASE = 'database.sql';

export function tarPath(value) {
  return process.platform === 'win32' ? String(value).replaceAll('\\', '/') : String(value);
}

export function safeRelativePath(value, label = '路径') {
  const relative = String(value || '').replaceAll('\\', '/');
  if (!relative || path.posix.isAbsolute(relative) || path.win32.isAbsolute(relative)
    || relative.split('/').some((segment) => !segment || segment === '.' || segment === '..')
    || relative.includes('\u0000')) {
    throw new Error(`${label}不是安全的相对路径`);
  }
  return relative;
}

export function resolveInside(root, relative, label = '路径') {
  const safe = safeRelativePath(relative, label);
  const base = path.resolve(root);
  const target = path.resolve(base, ...safe.split('/'));
  if (target !== base && !target.startsWith(base + path.sep)) throw new Error(`${label}越界`);
  return target;
}

export async function sha256File(file) {
  const hash = createHash('sha256');
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let position = 0;
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }
  } finally {
    await handle.close();
  }
  return hash.digest('hex');
}

export async function statFile(file, label = '文件') {
  let stat;
  try { stat = await fs.lstat(file); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`无法读取${label}：${error.message}`);
  }
  if (stat.isSymbolicLink()) throw new Error(`${label}不能是符号链接`);
  if (!stat.isFile()) throw new Error(`${label}必须是普通文件`);
  return stat;
}

export async function assertNoSymlinkComponents(root, target) {
  const base = path.resolve(root);
  const relative = path.relative(base, path.resolve(target));
  let current = base;
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) throw new Error('恢复路径不能包含符号链接');
      if (current !== path.resolve(target) && !stat.isDirectory()) throw new Error('恢复路径包含非目录组件');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
  }
}

export function validateFullBackupManifest(manifest) {
  if (!manifest || manifest.schemaVersion !== 1 || typeof manifest.createdAt !== 'string'
    || !manifest.database || !Array.isArray(manifest.files)
    || !/^[0-9a-f]{64}$/.test(manifest.database.sha256 || '')) {
    throw new Error('完整备份清单格式无效');
  }
  const seen = new Set();
  for (const entry of manifest.files) {
    if (!entry || !['media', 'uploads', 'knowledge', 'knowledgeCatalog', 'knowledgeIndex'].includes(entry.target)
      || typeof entry.archivePath !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sha256 || '')
      || !Number.isSafeInteger(entry.sizeBytes) || entry.sizeBytes < 0) {
      throw new Error('完整备份清单文件条目无效');
    }
    safeRelativePath(entry.archivePath, '归档路径');
    if (entry.target === 'knowledgeCatalog' || entry.target === 'knowledgeIndex') {
      if (entry.relative !== '') throw new Error('知识元数据归档路径无效');
    } else safeRelativePath(entry.relative, '恢复相对路径');
    if (seen.has(entry.archivePath)) throw new Error('完整备份清单包含重复归档路径');
    seen.add(entry.archivePath);
  }
  if (manifest.files.some((entry) => entry.archivePath === FULL_BACKUP_DATABASE)) throw new Error('数据库文件不能出现在文件清单中');
  return manifest;
}

export function parseFullRestoreArguments(argv) {
  let confirmed = false;
  let replaceFiles = false;
  let externalReady = false;
  let file = '';
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--yes') confirmed = true;
    else if (argument === '--replace-files') replaceFiles = true;
    else if (argument === '--external-objects-ready') externalReady = true;
    else if (argument === '--file') {
      if (file) throw new Error('--file 只能提供一次');
      if (!argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error('--file 后必须提供备份文件路径');
      file = argv[++index];
    } else if (argument.startsWith('--file=')) {
      if (file) throw new Error('--file 只能提供一次');
      file = argument.slice('--file='.length);
      if (!file) throw new Error('--file 后必须提供备份文件路径');
    } else throw new Error(`不支持的参数：${argument}`);
  }
  if (!confirmed || !file) throw new Error('完整恢复必须同时提供 --yes 和 --file');
  return { file: path.resolve(process.cwd(), file), replaceFiles, externalReady };
}
