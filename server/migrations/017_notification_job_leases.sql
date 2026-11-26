-- Reliable multi-process reminder delivery leases and retry visibility.
-- Convert the persisted schedule to a real instant so claims compare by time, not text.
ALTER TABLE notification_jobs ALTER COLUMN run_at TYPE TIMESTAMPTZ USING run_at::timestamptz;
ALTER TABLE notification_jobs ADD COLUMN locked_until TIMESTAMPTZ;
ALTER TABLE notification_jobs ADD COLUMN locked_by TEXT;
CREATE INDEX idx_notification_jobs_pending_claim ON notification_jobs(run_at, id) WHERE status = 'pending';
CREATE INDEX idx_notification_jobs_expired_lease ON notification_jobs(locked_until, run_at, id) WHERE status = 'processing';
