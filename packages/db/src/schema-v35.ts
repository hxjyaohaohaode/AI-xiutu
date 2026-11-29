/** Direct calls have their own membership. Removing a team membership also withdraws
 * outstanding invitations, including if that person later rejoins the team. */
export const schemaV35Sql = `
ALTER TABLE projects ADD COLUMN call_home boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX projects_call_home_idx ON projects(space_id) WHERE call_home;
CREATE TABLE team_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id),
  created_by uuid NOT NULL REFERENCES users(id),
  request_key uuid NOT NULL,
  initial_members uuid[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '8 hours'),
  ended_at timestamptz,
  UNIQUE(created_by, request_key), UNIQUE(id,space_id)
);
CREATE TABLE team_call_members (
  call_id uuid NOT NULL, space_id uuid NOT NULL, user_id uuid NOT NULL,
  state text NOT NULL CHECK(state IN ('pending','accepted','declined')),
  PRIMARY KEY(call_id,user_id),
  FOREIGN KEY(call_id,space_id) REFERENCES team_calls(id,space_id) ON DELETE CASCADE,
  FOREIGN KEY(space_id,user_id) REFERENCES memberships(space_id,user_id) ON DELETE CASCADE
);
CREATE INDEX team_call_inbox_idx ON team_call_members(user_id,call_id) WHERE state<>'declined';
`;
