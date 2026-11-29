/** A private draft home is separate from previously shareable creative projects.
 * A collection is an index only. Its target never becomes an access grant. */
export const schemaV34Sql = `
ALTER TABLE projects ADD COLUMN private_drafts boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX projects_private_drafts_idx ON projects(space_id)
  WHERE private_drafts AND deleted_at IS NULL;
CREATE TABLE document_collections (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project_id, document_id)
);
CREATE INDEX document_collections_source_idx ON document_collections(document_id);
`;
