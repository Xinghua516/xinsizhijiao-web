import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, projectRoot } from '../server/config.mjs';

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

function runCommand(command, args, env) {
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

export function parseRestoreArguments(argv) {
  let confirmed = false;
  let file = '';
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--yes') confirmed = true;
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
  if (!confirmed || !file) {
    throw new Error('恢复必须同时显式提供 --yes 和 --file。用法：node scripts/restore-postgres.mjs --yes --file backups/yyyyMMdd-HHmmss.sql');
  }
  return path.resolve(process.cwd(), file);
}

export async function restorePostgres(argv = process.argv.slice(2), dependencies = {}) {
  const inputFile = parseRestoreArguments(argv);
  const statFile = dependencies.stat || fs.stat;
  let stat;
  try { stat = await statFile(inputFile); } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`备份文件不存在：${inputFile}`);
    throw new Error(`无法读取备份文件：${error.message}`);
  }
  if (!stat.isFile()) throw new Error(`恢复目标不是普通文件：${inputFile}`);
  if (!stat.size) throw new Error(`备份文件为空：${inputFile}`);

  const settings = dependencies.connectionSettings ? dependencies.connectionSettings() : connectionSettings();
  const { args, database, env } = settings;
  const execute = dependencies.runCommand || runCommand;
  const logger = dependencies.logger || console;
  const query = `SELECT json_build_object('database', current_database(), 'role', current_user, 'isSuperuser', rolsuper)::text
    FROM pg_roles WHERE rolname = current_user`;
  const output = await execute('psql', [...args, '--quiet', '--tuples-only', '--no-align', '--set=ON_ERROR_STOP=1', `--command=${query}`], env);
  let target;
  try { target = JSON.parse(String(output).trim()); } catch {
    throw new Error('无法确认目标数据库身份，已取消恢复');
  }
  if (!target || typeof target.database !== 'string' || typeof target.role !== 'string' || !target.role || typeof target.isSuperuser !== 'boolean') {
    throw new Error('无法确认目标数据库身份，已取消恢复');
  }
  if (target.database !== database) {
    throw new Error(`目标数据库不匹配：配置为 ${database}，实际连接为 ${target.database}，已取消恢复`);
  }

  logger.log(`恢复前确认：目标数据库=${target.database}；当前角色=${target.role}；超级用户=${target.isSuperuser ? '是' : '否'}`);
  logger.log(`备份文件：${inputFile}（${stat.size} 字节）；即将覆盖或写入目标库中的对应对象。`);
  await execute('psql', [...args, '--set=ON_ERROR_STOP=1', '--single-transaction', `--file=${inputFile}`], env);
  logger.log(`恢复完成：${inputFile} -> 数据库 ${target.database}`);
  return { file: inputFile, database: target.database, role: target.role, bytes: stat.size };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  restorePostgres().catch((error) => {
    console.error(`数据库恢复失败：${error.message}`);
    process.exitCode = 1;
  });
}
