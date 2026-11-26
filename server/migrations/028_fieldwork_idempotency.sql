-- Preserve every accepted fieldwork request and its original response across resubmissions.
CREATE TABLE fieldwork_idempotency_keys (
  tenant_id TEXT NOT NULL,
  student_user_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) > 0),
  request_json JSONB NOT NULL CHECK (jsonb_typeof(request_json) = 'object'),
  response_json JSONB NOT NULL CHECK (jsonb_typeof(response_json) = 'object'),
  submission_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_user_id, idempotency_key),
  FOREIGN KEY (tenant_id, student_user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, submission_id) REFERENCES fieldwork_submissions(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX idx_fieldwork_idempotency_submission
  ON fieldwork_idempotency_keys(tenant_id, submission_id);
CREATE INDEX idx_fieldwork_idempotency_created
  ON fieldwork_idempotency_keys(created_at);

-- Existing keys remain replayable using the currently stored request and response.
INSERT INTO fieldwork_idempotency_keys(
  tenant_id, student_user_id, idempotency_key, request_json, response_json, submission_id
)
SELECT s.tenant_id, s.student_user_id, s.idempotency_key,
  jsonb_build_object(
    'pointId', s.point_id,
    'content', s.content,
    'attachmentIds', COALESCE((
      SELECT jsonb_agg(sf.file_id ORDER BY sf.file_id)
      FROM fieldwork_submission_files sf
      WHERE sf.tenant_id = s.tenant_id AND sf.submission_id = s.id
    ), '[]'::jsonb)
  ),
  jsonb_build_object(
    'id', s.id,
    'pointId', s.point_id,
    'routeVersion', v.version_no,
    'status', s.status,
    'submittedAt', to_char(s.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ),
  s.id
FROM fieldwork_submissions s
JOIN fieldwork_route_versions v
  ON v.tenant_id = s.tenant_id AND v.id = s.route_version_id;
