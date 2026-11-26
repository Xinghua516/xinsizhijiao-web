-- Supports selecting the latest answer per question without scanning answer history.
CREATE INDEX IF NOT EXISTS idx_answers_question_latest
  ON answers(question_id, created_at DESC, id DESC);