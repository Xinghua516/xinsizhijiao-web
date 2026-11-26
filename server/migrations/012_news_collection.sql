ALTER TABLE news_items ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'manual';
CREATE UNIQUE INDEX IF NOT EXISTS idx_news_tenant_url ON news_items(tenant_id, url);