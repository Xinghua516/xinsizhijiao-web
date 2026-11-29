ALTER TABLE media_assets ADD COLUMN source_url TEXT NOT NULL DEFAULT '';
ALTER TABLE media_assets ALTER COLUMN file_id DROP NOT NULL;
ALTER TABLE media_assets ADD CONSTRAINT media_assets_source_xor CHECK (
  (file_id IS NOT NULL AND source_url = '')
  OR (file_id IS NULL AND source_url <> '')
);
