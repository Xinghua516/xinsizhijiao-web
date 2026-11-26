-- 036: 会话活跃度与设备信息，供管理员在线状态监测使用
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS client_ip TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS user_agent TEXT NOT NULL DEFAULT '';

UPDATE sessions
SET last_seen_at = COALESCE(NULLIF(last_seen_at, ''), created_at)
WHERE last_seen_at IS NULL OR last_seen_at = '';

ALTER TABLE sessions
  ALTER COLUMN last_seen_at SET DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
ALTER TABLE sessions ALTER COLUMN last_seen_at SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sessions_tenant_seen ON sessions(tenant_id, last_seen_at);
