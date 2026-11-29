/** A fresh invitation must fence tickets and open sockets belonging to a prior invitation. */
export const schemaV37Sql = `
ALTER TABLE team_call_members ADD COLUMN invitation_epoch uuid NOT NULL DEFAULT gen_random_uuid();
`;
