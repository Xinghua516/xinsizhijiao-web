import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { all, closeDb, run, transaction } from '../server/db.mjs';

function parseArguments(argv) {
  const command = argv[0] || '';
  if (!['status', 'enable', 'disable'].includes(command)) throw new Error('用法：npm run db:rls -- status|enable --yes --backup-file <file> --preflight-file <file>|disable --yes');
  let confirmed = false;
  let backupFile = '';
  let preflightFile = '';
  for (let index = 1; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--yes') confirmed = true;
    else if (argument === '--backup-file' || argument === '--preflight-file') {
      if (!argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error(`${argument} 后必须提供文件路径`);
      const value = path.resolve(argv[++index]);
      if (argument === '--backup-file') {
        if (backupFile) throw new Error('--backup-file 只能提供一次');
        backupFile = value;
      } else {
        if (preflightFile) throw new Error('--preflight-file 只能提供一次');
        preflightFile = value;
      }
    } else throw new Error(`不支持的 RLS 参数：${argument}`);
  }
  if (command !== 'status' && !confirmed) throw new Error('启用或禁用 RLS 必须显式提供 --yes');
  if (command === 'enable' && (!backupFile || !preflightFile)) {
    throw new Error('启用 RLS 必须同时提供 --backup-file 和 --preflight-file');
  }
  if (command !== 'enable' && (backupFile || preflightFile)) throw new Error('备份与预检参数仅用于启用 RLS');
  return { command, confirmed, backupFile, preflightFile };
}

async function scopedTables(query = all) {
  return await query(`SELECT c.relname AS table_name, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
    EXISTS(SELECT 1 FROM pg_policies p WHERE p.schemaname = n.nspname AND p.tablename = c.relname AND p.policyname = 'tenant_isolation') AS has_policy
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema() AND c.relkind = 'r'
      AND c.relname NOT IN ('users', 'sessions', 'password_reset_tokens', 'auth_rate_limits')
      AND EXISTS(SELECT 1 FROM information_schema.columns col
        WHERE col.table_schema = n.nspname AND col.table_name = c.relname AND col.column_name = 'tenant_id')
    ORDER BY c.relname`);
}

export async function rlsStatus() {
  const tables = await scopedTables();
  return {
    tables: tables.length,
    enabled: tables.filter((table) => table.enabled).length,
    forced: tables.filter((table) => table.forced).length,
    withPolicy: tables.filter((table) => table.has_policy).length,
    missingPolicy: tables.filter((table) => !table.has_policy).map((table) => table.table_name),
  };
}

async function validateEnableEvidence({ backupFile, preflightFile }) {
  if (!backupFile || !preflightFile) throw new Error('启用 RLS 缺少备份或预检证据');
  const backupStat = await fs.stat(backupFile);
  if (!backupStat.isFile() || !backupStat.size) throw new Error('RLS 启用备份必须是非空普通文件');
  if (!/\.(?:sql|tar\.gz)$/i.test(backupFile)) throw new Error('RLS 启用备份必须是 .sql 或 .tar.gz 文件');
  let report;
  try { report = JSON.parse(await fs.readFile(preflightFile, 'utf8')); } catch (error) {
    throw new Error(`无法读取 RLS 预检结果：${error.message}`);
  }
  if (report.mode !== 'READ_ONLY' || !Array.isArray(report.findings) || !Array.isArray(report.appliedMigrations)) {
    throw new Error('RLS 预检结果格式无效');
  }
  const blockers = report.findings.filter((finding) => finding?.severity === 'blocker');
  if (blockers.length) throw new Error(`RLS 预检存在阻断项：${blockers.map((finding) => finding.check).join('；')}`);
  if (report.pendingMigrations?.length || report.unknownAppliedMigrations?.length || report.migrationNameMismatches?.length) {
    throw new Error('RLS 预检存在待迁移、未知迁移或迁移命名不一致');
  }
  if (report.unvalidatedForeignKeys?.length) throw new Error('RLS 预检存在未验证外键');
  if (!report.appliedMigrations.includes('032')) throw new Error('RLS 预检结果尚未包含迁移 032');
  return { backupFile, preflightFile };
}

export async function setRlsEnabled(enabled, evidence = {}) {
  if (enabled) await validateEnableEvidence(evidence);
  return await transaction(async () => {
    const tables = await scopedTables();
    const missing = tables.filter((table) => !table.has_policy);
    if (missing.length) throw new Error(`缺少 tenant_isolation 策略：${missing.map((table) => table.table_name).join(', ')}`);
    for (const table of tables) {
      if (!/^[a-z_][a-z0-9_]*$/.test(table.table_name)) throw new Error('RLS 表名格式无效');
      if (enabled) {
        await run(`ALTER TABLE ${table.table_name} ENABLE ROW LEVEL SECURITY`);
        await run(`ALTER TABLE ${table.table_name} FORCE ROW LEVEL SECURITY`);
      } else {
        await run(`ALTER TABLE ${table.table_name} NO FORCE ROW LEVEL SECURITY`);
        await run(`ALTER TABLE ${table.table_name} DISABLE ROW LEVEL SECURITY`);
      }
    }
    return await rlsStatus();
  });
}

export async function rlsCommand(argv = process.argv.slice(2)) {
  const { command, backupFile, preflightFile } = parseArguments(argv);
  if (command === 'status') return await rlsStatus();
  return await setRlsEnabled(command === 'enable', { backupFile, preflightFile });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  rlsCommand().then((result) => console.log(JSON.stringify(result, null, 2))).catch((error) => {
    console.error(`RLS 操作失败：${error.message}`);
    process.exitCode = 1;
  }).finally(() => closeDb());
}
