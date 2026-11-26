import fs from 'node:fs';
import path from 'node:path';
import { all, get } from '../db.mjs';
import { db } from '../db.mjs';
import { config, projectRoot } from '../config.mjs';
import { HttpError } from '../auth.mjs';
import { assertRole } from './authorization.mjs';
import { notificationListenerMetrics } from './notifications.mjs';

const startedAt = Date.now();
const stats = { requests: 0, errors: 0, totalDurationMs: 0 };
const expectedMigrations = fs.readdirSync(path.join(projectRoot, 'server', 'migrations'))
  .filter((file) => file.endsWith('.sql'))
  .map((file) => file.split('_')[0])
  .sort();

export function recordApiRequest(durationMs, failed = false) {
  const duration = Number(durationMs);
  stats.requests += 1;
  if (Number.isFinite(duration) && duration > 0) stats.totalDurationMs += duration;
  if (failed === true) stats.errors += 1;
}

function poolMetric(value, fallback = 0) {
  const metric = Number(value);
  return Number.isFinite(metric) && metric >= 0 ? metric : fallback;
}

export function healthSummary() {
  return {
    status: 'ok',
    service: 'xinsizhijiao-api',
    time: new Date().toISOString(),
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    database: {
      total: poolMetric(db.totalCount),
      idle: poolMetric(db.idleCount),
      waiting: poolMetric(db.waitingCount),
      max: poolMetric(db.options?.max, poolMetric(config.dbPoolMax)),
    },
    requests: {
      total: stats.requests,
      errors: stats.errors,
      averageMs: stats.requests ? Number((stats.totalDurationMs / stats.requests).toFixed(2)) : 0,
    },
    notifications: notificationListenerMetrics(),
  };
}

export async function readinessSummary({ query = get, list = all } = {}) {
  try {
    await query('SELECT 1 AS ok');
    const schema = await query("SELECT to_regclass('schema_migrations') IS NOT NULL AS exists");
    if (!schema?.exists) throw new HttpError(503, '数据库 schema 尚未初始化', 'NOT_READY');
    const rows = await list('SELECT version FROM schema_migrations ORDER BY version');
    const migrations = rows.map((row) => String(row.version)).sort();
    const applied = new Set(migrations);
    const expected = new Set(expectedMigrations);
    const unknown = migrations.filter((version) => !expected.has(version));
    const pending = expectedMigrations.filter((version) => !applied.has(version));
    if (unknown.length || pending.length) throw new HttpError(503, '数据库迁移版本与当前服务不一致', 'NOT_READY');
    return { status: 'ready', database: 'postgresql', migrations };
  } catch (error) {
    if (error instanceof HttpError && error.code === 'NOT_READY') throw error;
    throw new HttpError(503, '数据库暂不可用，服务尚未就绪', 'NOT_READY');
  }
}

function count(value) {
  const result = Number(value);
  return Number.isSafeInteger(result) && result >= 0 ? result : 0;
}

export async function adminOperations(user, { query = get, notificationStreams } = {}) {
  assertRole(user, ['admin']);
  const tenantId = user.tenantId;
  const [failedJobs, pendingJobs, failedPreclassDigests, aiErrors, auditCount] = await Promise.all([
    query("SELECT COUNT(*)::int AS count FROM notification_jobs WHERE tenant_id = ? AND status = 'failed'", tenantId),
    query("SELECT COUNT(*)::int AS count FROM notification_jobs WHERE tenant_id = ? AND status IN ('pending','processing')", tenantId),
    query("SELECT COUNT(*)::int AS count FROM preclass_digest_jobs WHERE tenant_id = ? AND status = 'failed'", tenantId),
    query("SELECT COUNT(*)::int AS count FROM ai_requests WHERE tenant_id = ? AND status = 'error'", tenantId),
    query('SELECT COUNT(*)::int AS count FROM audit_logs WHERE tenant_id = ?', tenantId),
  ]);
  const health = healthSummary();
  return {
    ...health,
    notifications: {
      ...health.notifications,
      ...(notificationStreams ? { streams: {
        connections: count(notificationStreams.connections),
        maxConnections: count(notificationStreams.maxConnections),
        maxPerUser: count(notificationStreams.maxPerUser),
      } } : {}),
    },
    jobs: {
      failed: count(failedJobs?.count),
      pending: count(pendingJobs?.count),
      failedPreclassDigests: count(failedPreclassDigests?.count),
    },
    ai: { errors: count(aiErrors?.count) },
    audit: { records: count(auditCount?.count) },
  };
}
