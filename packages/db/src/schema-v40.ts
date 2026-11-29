export const schemaV40Sql = `
ALTER TABLE community_cases ADD COLUMN initial_upheld boolean NOT NULL DEFAULT false;
ALTER TABLE crew_projects ADD COLUMN pending_owner uuid REFERENCES users(id);
CREATE TABLE crew_file_comments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),crew_id uuid NOT NULL REFERENCES crew_projects(id),document_id uuid NOT NULL REFERENCES documents(id),
 author uuid NOT NULL REFERENCES users(id),body text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
`;
