-- Reuse the one-time credential table for both password resets and student activation.
ALTER TABLE password_reset_tokens
  ADD COLUMN purpose TEXT NOT NULL DEFAULT 'reset'
  CHECK (purpose IN ('reset', 'activation'));
