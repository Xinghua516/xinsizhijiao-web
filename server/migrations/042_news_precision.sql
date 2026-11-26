ALTER TABLE news_items ADD COLUMN IF NOT EXISTS published_precision TEXT NOT NULL DEFAULT 'minute';

UPDATE news_items
SET published_precision = 'date'
WHERE published_precision = 'minute'
  AND pg_input_is_valid(published_at, 'timestamptz')
  AND to_char(published_at::timestamptz AT TIME ZONE 'Asia/Shanghai', 'HH24:MI:SS') = '00:00:00';
