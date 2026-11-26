import { HttpError } from '../auth.mjs';
import { config } from '../config.mjs';
import { get } from '../db.mjs';

export async function tenantStorageUsage(tenantId) {
  const [quota, usage] = await Promise.all([
    get("SELECT value_json FROM app_meta WHERE tenant_id = ? AND key = 'storageQuotaBytes'", tenantId),
    get("SELECT COUNT(*)::int AS count, COALESCE(SUM(size), 0)::bigint AS bytes FROM files WHERE tenant_id = ? AND (status = 'ready' OR (status = 'pending' AND (upload_expires_at IS NULL OR upload_expires_at::timestamptz > now())))", tenantId),
  ]);
  const configured = quota ? Number(JSON.parse(quota.value_json)) : config.tenantStorageQuotaBytes;
  const limitBytes = Number.isSafeInteger(configured) && configured > 0 ? configured : config.tenantStorageQuotaBytes;
  return { limitBytes, usedBytes: Number(usage?.bytes) || 0, reservedFiles: Number(usage?.count) || 0 };
}

export async function assertStorageQuota(tenantId, additionalBytes) {
  const usage = await tenantStorageUsage(tenantId);
  if (usage.usedBytes + Number(additionalBytes) > usage.limitBytes) {
    throw new HttpError(413, '租户存储配额不足，请联系管理员调整配额', 'STORAGE_QUOTA_EXCEEDED');
  }
  return usage;
}
