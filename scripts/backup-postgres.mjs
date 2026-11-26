import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, projectRoot } from '../server/config.mjs';
import { closeDb, get } from '../server/db.mjs';

function connectionSettings() {
  const env = { ...process.env, PGCONNECT_TIMEOUT: '10' };
  const args = ['--no-password'];
  let database;
  if (config.databaseUrl) {
    delete env.DATABASE_URL;
    let url;
    try { url = new URL(config.databaseUrl); } catch {
      throw new Error('DATABASE_URL 不是合法的 PostgreSQL 连接地址');
    }
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('DATABASE_URL 必须使用 postgres 或 postgresql 协议');
    try { database = decodeURIComponent(url.pathname.replace(/^\/+/, '')); } catch {
      throw new Error('DATABASE_URL 中的数据库名编码无效');
    }
    if (!database || database.includes('/')) throw new Error('DATABASE_URL 必须指定目标数据库名');
    if (url.hostname) args.push('--host', url.hostname);
    if (url.port) args.push('--port', url.port);
    if (url.username) args.push('--username', decodeURIComponent(url.username));
    if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
    const sslMode = url.searchParams.get('sslmode') || config.dbSslMode;
    if (sslMode) env.PGSSLMODE = sslMode;
    const sslRootCert = url.searchParams.get('sslrootcert');
    if (sslRootCert) env.PGSSLROOTCERT = sslRootCert;
    else if (config.dbSslCaFile) env.PGSSLROOTCERT = path.resolve(projectRoot, config.dbSslCaFile);
    const options = url.searchParams.get('options');
    if (options) env.PGOPTIONS = options;
  } else {
    database = config.dbName;
    args.push('--host', config.dbHost, '--port', String(config.dbPort), '--username', config.dbUser);
    env.PGPASSWORD = config.dbPassword || '';
    if (config.dbSslMode) env.PGSSLMODE = config.dbSslMode;
    if (config.dbSslCaFile) env.PGSSLROOTCERT = path.resolve(projectRoot, config.dbSslCaFile);
  }
  if (!env.PGOPTIONS && config.dbSchema && config.dbSchema !== 'public') {
    env.PGOPTIONS = `-c search_path=${config.dbSchema},public`;
  }
  args.push('--dbname', database);
  return { args, database, env };
}

export function runCommand(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      if (stdout.length < 64 * 1024) stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 64 * 1024) stderr += chunk.toString();
    });
    child.on('error', (error) => {
      reject(new Error(error.code === 'ENOENT'
        ? `未找到 ${command}，请先安装 PostgreSQL 客户端工具并将其加入 PATH`
        : `${command} 启动失败：${error.message}`));
    });
    child.on('close', (code, signal) => {
      if (code === 0) return resolve(stdout);
      const secret = env.PGPASSWORD || '';
      const safeStderr = (secret ? stderr.trim().split(secret).join('[已隐藏]') : stderr.trim()) || '无详细错误输出';
      reject(new Error(`${command} 执行失败（${signal ? `信号 ${signal}` : `退出码 ${code}`}）：${safeStderr}`));
    });
  });
}

function backupFilename(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.sql`;
}

export async function backupPostgres(dependencies = {}) {
  const settings = dependencies.connectionSettings ? dependencies.connectionSettings() : connectionSettings();
  const { args, database, env } = settings;
  const queryRole = dependencies.queryRole || (() => get('SELECT current_user AS name, rolsuper AS is_superuser FROM pg_roles WHERE rolname = current_user'));
  const execute = dependencies.runCommand || runCommand;
  const close = dependencies.closeDb || closeDb;
  const logger = dependencies.logger || console;
  const backupDir = dependencies.backupDir || path.join(projectRoot, 'backups');
  const timestamp = dependencies.now ? dependencies.now() : new Date();
  const outputFile = path.join(backupDir, backupFilename(timestamp));
  await fs.mkdir(backupDir, { recursive: true, mode: 0o700 });
  let role;
  let outputCreated = false;
  try {
    role = await queryRole();
    if (!role?.name) throw new Error('无法读取当前数据库角色');
    logger.log(`目标数据库：${database}；当前角色：${role.name}；超级用户：${role.is_superuser ? '是' : '否'}`);
    if (role.is_superuser) logger.log('警告：当前使用超级用户备份，生产环境建议改用仅具所需导出权限的最小权限角色。');

    let handle;
    try {
      handle = await fs.open(outputFile, 'wx', 0o600);
      outputCreated = true;
      await handle.close();
    } catch (error) {
      if (outputCreated) await fs.rm(outputFile, { force: true }).catch(() => {});
      if (error.code === 'EEXIST') throw new Error(`备份文件已存在：${outputFile}，请稍后重试`);
      throw error;
    }
    let stat;
    try {
      await execute('pg_dump', [...args, '--format=plain', '--no-owner', '--no-privileges', `--file=${outputFile}`], env);
      stat = await fs.stat(outputFile);
      if (!stat.size) throw new Error('pg_dump 未生成有效备份内容');
    } catch (error) {
      if (outputCreated) await fs.rm(outputFile, { force: true }).catch(() => {});
      throw error;
    }
    logger.log(`备份完成：${outputFile}（${stat.size} 字节）`);
    return { file: outputFile, database, role: role.name, isSuperuser: Boolean(role.is_superuser), bytes: stat.size };
  } finally {
    await close();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  backupPostgres().catch((error) => {
    console.error(`数据库备份失败：${error.message}`);
    process.exitCode = 1;
  });
}
