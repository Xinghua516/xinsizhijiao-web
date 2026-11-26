ALTER TABLE knowledge_documents ADD COLUMN source_type TEXT NOT NULL DEFAULT 'courseware';
ALTER TABLE knowledge_documents ADD COLUMN source_key TEXT NOT NULL DEFAULT '';
ALTER TABLE knowledge_passages ADD COLUMN section TEXT NOT NULL DEFAULT '';
ALTER TABLE knowledge_passages ADD COLUMN locator TEXT NOT NULL DEFAULT '';
ALTER TABLE knowledge_passages ADD COLUMN chapter_code TEXT NOT NULL DEFAULT '';
ALTER TABLE knowledge_passages ADD COLUMN chunk_index INTEGER NOT NULL DEFAULT 0;
ALTER TABLE knowledge_passages ADD COLUMN quality TEXT NOT NULL DEFAULT 'source';

UPDATE knowledge_documents SET source_key = title WHERE source_key = '';
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_source ON knowledge_documents(tenant_id, course_id, source_type, source_key, status);
CREATE INDEX IF NOT EXISTS idx_knowledge_passages_locator ON knowledge_passages(document_id, chapter_code, slide, locator);
