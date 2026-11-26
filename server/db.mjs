import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { config, projectRoot } from './config.mjs';

const { Pool, types } = pg;
types.setTypeParser(20, (value) => Number(value));
const transactionContext = new AsyncLocalStorage();
const requestContext = new AsyncLocalStorage();
function sslOptions() {
  const mode = config.dbSslMode;
  if (!mode) return undefined;
  if (!['disable', 'require', 'verify-full'].includes(mode)) throw new Error('DB_SSL_MODE 必须是 disable、require 或 verify-full。');
  if (mode === 'disable') {
    if (config.nodeEnv === 'production') throw new Error('生产环境禁止关闭数据库 TLS；如确为本机隔离数据库，需先评审部署边界。');
    return false;
  }
  const options = { rejectUnauthorized: mode === 'verify-full' };
  if (config.dbSslCaFile) options.ca = fs.readFileSync(path.resolve(projectRoot, config.dbSslCaFile), 'utf8');
  return options;
}
export const databaseSslOptions = sslOptions();
const databaseSsl = databaseSslOptions;
const poolOptions = config.databaseUrl
  ? { connectionString: config.databaseUrl }
  : {
      host: config.dbHost,
      port: config.dbPort,
      database: config.dbName,
      user: config.dbUser,
      password: config.dbPassword,
    };

export const db = new Pool({
  ...poolOptions,
  ...(databaseSsl === undefined ? {} : { ssl: databaseSsl }),
  max: config.dbPoolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  application_name: 'xinsizhijiao',
  ...(config.dbSchema !== 'public' ? { options: `-c search_path=${config.dbSchema},public` } : {}),
});

db.on('error', (error) => console.error('PostgreSQL 空闲连接错误：', error.message));

export const now = () => new Date().toISOString();
export const newId = () => randomUUID();

export async function withDatabaseContext(context, callback) {
  if (typeof callback !== 'function') throw new TypeError('数据库上下文回调必须是函数');
  const client = await db.connect();
  const tenantId = String(context?.tenantId || '');
  const userId = String(context?.userId || '');
  const accountType = String(context?.accountType || '');
  const bypassRls = context?.bypassRls === true;
  let failed = false;
  try {
    await client.query(`SELECT set_config('app.tenant_id', $1, false), set_config('app.user_id', $2, false),
      set_config('app.account_type', $3, false), set_config('app.bypass_rls', $4, false)`,
    [tenantId, userId, accountType, bypassRls ? 'on' : 'off']);
    return await requestContext.run({ client, tenantId, userId, accountType, bypassRls }, callback);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    await client.query(`SELECT set_config('app.tenant_id', '', false), set_config('app.user_id', '', false),
      set_config('app.account_type', '', false), set_config('app.bypass_rls', 'off', false)`).catch(() => { failed = true; });
    client.release(failed);
  }
}

function postgresSql(sql, params = []) {
  let output = '';
  let state = 'normal';
  let index = 0;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (state === 'single') {
      output += ch;
      if (ch === "'" && next === "'") { output += next; i += 1; }
      else if (ch === "'") state = 'normal';
      continue;
    }
    if (state === 'double') {
      output += ch;
      if (ch === '"' && next === '"') { output += next; i += 1; }
      else if (ch === '"') state = 'normal';
      continue;
    }
    if (state === 'line-comment') {
      output += ch;
      if (ch === '\n') state = 'normal';
      continue;
    }
    if (state === 'block-comment') {
      output += ch;
      if (ch === '*' && next === '/') { output += next; i += 1; state = 'normal'; }
      continue;
    }
    if (ch === "'") { output += ch; state = 'single'; continue; }
    if (ch === '"') { output += ch; state = 'double'; continue; }
    if (ch === '-' && next === '-') { output += ch + next; i += 1; state = 'line-comment'; continue; }
    if (ch === '/' && next === '*') { output += ch + next; i += 1; state = 'block-comment'; continue; }
    if (ch === '?') { output += `$${++index}`; continue; }
    output += ch;
  }
  if (index !== params.length) throw new Error(`SQL 占位符数量不匹配：期望 ${index} 个参数，收到 ${params.length} 个`);
  return output;
}

async function query(sql, params = []) {
  const client = transactionContext.getStore()?.client || requestContext.getStore()?.client;
  const statement = postgresSql(sql, params);
  return client ? client.query(statement, params) : db.query(statement, params);
}

export async function all(sql, ...params) {
  const result = await query(sql, params);
  return result.rows;
}

export async function get(sql, ...params) {
  const result = await query(sql, params);
  return result.rows[0] || null;
}

export async function run(sql, ...params) {
  const result = await query(sql, params);
  return {
    changes: result.rowCount ?? 0,
    lastInsertRowid: result.rows[0]?.id ?? null,
    rows: result.rows,
  };
}

let savepointSequence = 0;

function runAfterCommitCallbacks(callbacks) {
  for (const callback of callbacks) {
    try {
      const result = callback();
      if (result && typeof result.catch === 'function') result.catch((error) => console.error('提交后回调失败：', error.message));
    } catch (error) {
      console.error('提交后回调失败：', error.message);
    }
  }
}

// Registers side effects that must only run after the outermost commit. Outside a
// transaction the preceding statement is already committed, so defer to the next tick.
export function afterCommit(callback) {
  if (typeof callback !== 'function') throw new TypeError('afterCommit 回调必须是函数');
  const context = transactionContext.getStore();
  if (context) context.afterCommit.push(callback);
  else queueMicrotask(() => runAfterCommitCallbacks([callback]));
}

export async function transaction(callback, options = {}) {
  const parent = transactionContext.getStore();
  if (parent) {
    const savepoint = `sp_${++savepointSequence}`;
    const context = { client: parent.client, afterCommit: [] };
    if (options.afterCommit) {
      for (const callback of Array.isArray(options.afterCommit) ? options.afterCommit : [options.afterCommit]) context.afterCommit.push(callback);
    }
    await parent.client.query(`SAVEPOINT ${savepoint}`);
    try {
      const result = await transactionContext.run(context, callback);
      await parent.client.query(`RELEASE SAVEPOINT ${savepoint}`);
      parent.afterCommit.push(...context.afterCommit);
      return result;
    } catch (error) {
      await parent.client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
      await parent.client.query(`RELEASE SAVEPOINT ${savepoint}`);
      throw error;
    }
  }

  const requestClient = requestContext.getStore()?.client;
  const client = requestClient || await db.connect();
  const context = { client, afterCommit: [] };
  let result;
  if (options.afterCommit) {
    for (const callback of Array.isArray(options.afterCommit) ? options.afterCommit : [options.afterCommit]) context.afterCommit.push(callback);
  }
  try {
    await client.query('BEGIN');
    result = await transactionContext.run(context, callback);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    if (!requestClient) client.release();
  }
  runAfterCommitCallbacks(context.afterCommit);
  return result;
}

export async function migrate() {
  const migrationsDir = path.join(projectRoot, 'server', 'migrations');
  const files = fs.readdirSync(migrationsDir).filter((file) => file.endsWith('.sql')).sort();
  const results = [];
  await transaction(async () => {
    await get('SELECT pg_advisory_xact_lock(hashtext(?))', 'xinsizhijiao-schema-migrations-v1');
    await run(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    )`);
    const applied = new Set((await all('SELECT version FROM schema_migrations')).map((row) => row.version));
    for (const file of files) {
      const version = file.split('_')[0];
      if (applied.has(version)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      try {
        await transaction(async () => {
          await query(sql);
          await query('INSERT INTO schema_migrations(version, name) VALUES (?, ?)', [version, file]);
        });
        results.push(file);
      } catch (error) {
        throw new Error(`迁移失败 ${file}: ${error.message}`);
      }
    }
  });
  return results;
}

export async function closeDb() {
  await db.end();
}
