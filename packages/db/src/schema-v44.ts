export const schemaV44Sql = `
CREATE TABLE sheet_personal_views (
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK(version>0),
  settings jsonb NOT NULL,
  PRIMARY KEY(document_id,actor_id)
);
`;
