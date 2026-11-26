-- Existing databases created before the feature meta keys were expanded only have
-- partial app_meta rows. Backfill missing feature configuration from the default
-- tenant once, without overwriting tenant-specific values or copying school
-- identity/quota settings.
INSERT INTO app_meta(tenant_id, key, value_json, updated_at)
SELECT t.id, d.key, d.value_json,
       to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
FROM tenants t
JOIN app_meta d ON d.tenant_id = 'default'
WHERE t.id <> 'default'
  AND d.key IN (
    'courseChapters', 'paperTypes', 'authoritySources', 'coursePlan',
    'debateTopics', 'suggestedQuestions', 'previewQuestions',
    'knowledgeMeta', 'knowledgeChapters'
  )
  AND NOT EXISTS (
    SELECT 1 FROM app_meta a WHERE a.tenant_id = t.id AND a.key = d.key
  )
ON CONFLICT (tenant_id, key) DO NOTHING;
