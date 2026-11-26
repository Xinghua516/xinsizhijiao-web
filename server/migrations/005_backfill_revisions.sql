INSERT INTO content_revisions(id, tenant_id, entity_type, entity_id, revision, content_json, created_by, created_at)
SELECT replace(gen_random_uuid()::text, '-', ''), tenant_id, 'knowledge_note', id, 1,
  jsonb_build_object('title', title, 'content_md', content_md, 'tags', tags_json::jsonb, 'folder', folder)::text, created_by, created_at
FROM knowledge_notes
WHERE NOT EXISTS (
  SELECT 1 FROM content_revisions cr WHERE cr.entity_type = 'knowledge_note' AND cr.entity_id = knowledge_notes.id
);

INSERT INTO content_revisions(id, tenant_id, entity_type, entity_id, revision, content_json, created_by, created_at)
SELECT replace(gen_random_uuid()::text, '-', ''), a.tenant_id, 'submission', sub.id, GREATEST(sub.revision, 1),
  jsonb_build_object('content', sub.content, 'submittedAt', sub.updated_at)::text, sub.user_id, sub.created_at
FROM submissions sub JOIN assignments a ON a.id = sub.assignment_id
WHERE NOT EXISTS (
  SELECT 1 FROM content_revisions cr WHERE cr.entity_type = 'submission' AND cr.entity_id = sub.id
);
