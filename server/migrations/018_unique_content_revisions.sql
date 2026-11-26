-- One immutable history slot per tenant-scoped entity revision.
ALTER TABLE content_revisions
  ADD CONSTRAINT content_revisions_tenant_entity_revision_key UNIQUE (tenant_id, entity_type, entity_id, revision);
