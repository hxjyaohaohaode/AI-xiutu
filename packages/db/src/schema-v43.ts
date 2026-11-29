export const schemaV43Sql = `
CREATE TABLE sheet_form_responses (
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  form_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  document_version integer NOT NULL CHECK (document_version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (document_id, actor_id, request_id)
);
CREATE INDEX sheet_form_collection ON sheet_form_responses(document_id,form_id,actor_id);
`;
