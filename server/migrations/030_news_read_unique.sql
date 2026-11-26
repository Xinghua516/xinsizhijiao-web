CREATE UNIQUE INDEX IF NOT EXISTS idx_learning_daily_news_read_unique
  ON learning_events(tenant_id, user_id, (payload_json::jsonb ->> 'newsId'))
  WHERE type = 'review'
    AND payload_json::jsonb ->> 'kind' = 'daily_news_read'
    AND payload_json::jsonb ->> 'newsId' IS NOT NULL;
