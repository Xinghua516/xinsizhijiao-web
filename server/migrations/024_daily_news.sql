ALTER TABLE news_items ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'politics';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'news_items_category_check' AND conrelid = 'news_items'::regclass
  ) THEN
    ALTER TABLE news_items ADD CONSTRAINT news_items_category_check
      CHECK (category IN ('politics', 'youth', 'campus'));
  END IF;
END $$;

-- Existing collector rows were political news. New collectors always set an explicit category.
UPDATE news_items SET category = 'politics' WHERE category IS NULL;
CREATE INDEX IF NOT EXISTS idx_news_tenant_latest
  ON news_items(tenant_id, origin, published_at DESC, created_at DESC, id DESC);
