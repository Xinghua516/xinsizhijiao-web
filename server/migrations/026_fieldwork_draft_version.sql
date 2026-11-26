-- Keep the published route current while teachers prepare a replacement version.
ALTER TABLE fieldwork_routes
  ADD COLUMN draft_version_no INTEGER;

ALTER TABLE fieldwork_routes
  ADD CONSTRAINT fieldwork_routes_draft_version_no_check
  CHECK (draft_version_no IS NULL OR (draft_version_no > 0 AND draft_version_no <> current_version_no));

ALTER TABLE fieldwork_routes
  ADD CONSTRAINT fieldwork_routes_draft_version_no_fkey
  FOREIGN KEY (id, draft_version_no)
  REFERENCES fieldwork_route_versions(route_id, version_no)
  ON DELETE RESTRICT;

CREATE INDEX idx_fieldwork_routes_draft_version
  ON fieldwork_routes(id, draft_version_no)
  WHERE draft_version_no IS NOT NULL;
