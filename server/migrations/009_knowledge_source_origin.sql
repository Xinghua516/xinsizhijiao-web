ALTER TABLE knowledge_note_sources ADD COLUMN managed INTEGER NOT NULL DEFAULT 0;
UPDATE knowledge_note_sources SET managed = 1 WHERE source_type = 'passage' AND source_id LIKE 'kp-%';
