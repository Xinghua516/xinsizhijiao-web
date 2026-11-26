CREATE TABLE answer_idempotency_keys (
  tenant_id TEXT NOT NULL,
  teacher_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  answer_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, teacher_id, idempotency_key),
  FOREIGN KEY (tenant_id, teacher_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, answer_id) REFERENCES answers(tenant_id, id) ON DELETE CASCADE,
  CHECK (length(idempotency_key) BETWEEN 1 AND 180)
);
CREATE INDEX idx_answer_idempotency_created ON answer_idempotency_keys(created_at);