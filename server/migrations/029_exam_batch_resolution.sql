-- Score previews can be explicitly cancelled or superseded by a corrected import.
-- Resolution is recorded by the service in audit_logs; no score rows are deleted.
ALTER TABLE exam_score_import_batches DROP CONSTRAINT exam_score_import_batches_status_check;
ALTER TABLE exam_score_import_batches ADD CONSTRAINT exam_score_import_batches_status_check
  CHECK (status IN ('uploaded','validated','confirmed','failed','cancelled','superseded'));

-- Invalid scored rows must remain persistable as error previews. Confirmation still
-- rejects every row with errors (and scored NULLs) before writing formal scores.
ALTER TABLE exam_score_import_rows DROP CONSTRAINT exam_score_import_rows_check;
ALTER TABLE exam_score_import_rows ADD CONSTRAINT exam_score_import_rows_status_score_check
  CHECK (
    (score_status = 'scored' AND (score IS NOT NULL OR jsonb_array_length(errors_json::jsonb) > 0))
    OR (score_status IN ('absent','exempt') AND score IS NULL)
  );
