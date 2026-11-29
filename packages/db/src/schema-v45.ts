export const schemaV45Sql = `
CREATE TABLE sheet_reports (
  report_id uuid PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id),
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  source_version integer NOT NULL CHECK (source_version > 0),
  generated_section text NOT NULL,
  generated_at timestamptz NOT NULL,
  UNIQUE(source_id,author_id,request_id),
  CHECK (report_id <> source_id)
);
`;
