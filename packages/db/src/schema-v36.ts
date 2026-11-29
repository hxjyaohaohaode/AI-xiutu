/** The immutable request reference also allows idempotent replay after a project
 * is purged. A live same-space join supplies the actual disclosure at read time. */
export const schemaV36Sql = `
ALTER TABLE team_calls ADD COLUMN linked_project_id uuid;
`;
