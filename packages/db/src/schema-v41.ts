export const schemaV41Sql = `
INSERT INTO creator_profiles(user_id) SELECT id FROM users ON CONFLICT DO NOTHING;
CREATE FUNCTION create_creator_profile() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO creator_profiles(user_id) VALUES(NEW.id) ON CONFLICT DO NOTHING; RETURN NEW; END $$;
CREATE TRIGGER social_profile_after_signup AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION create_creator_profile();
CREATE TABLE project_discussions(project_id uuid PRIMARY KEY REFERENCES projects(id),room_id uuid UNIQUE NOT NULL REFERENCES social_rooms(id));
CREATE FUNCTION social_room_allowed(room uuid,actor uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT NOT EXISTS(SELECT 1 FROM project_discussions d WHERE d.room_id=room)
 OR EXISTS(SELECT 1 FROM project_discussions d JOIN projects p ON p.id=d.project_id AND p.deleted_at IS NULL
 JOIN memberships m ON m.space_id=p.space_id AND m.user_id=actor WHERE d.room_id=room) $$;
CREATE FUNCTION remove_project_discussion_member() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 UPDATE social_room_members m SET status='removed',draft='',draft_version=draft_version+1
 FROM project_discussions d JOIN projects p ON p.id=d.project_id WHERE d.room_id=m.room_id AND m.user_id=OLD.user_id AND p.space_id=OLD.space_id;
 RETURN OLD; END $$;
CREATE TRIGGER social_project_member_left AFTER DELETE ON memberships FOR EACH ROW EXECUTE FUNCTION remove_project_discussion_member();
CREATE TABLE social_transfers(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),room_id uuid NOT NULL REFERENCES social_rooms(id),creator uuid NOT NULL REFERENCES users(id),
 project_id uuid NOT NULL REFERENCES projects(id),kind text NOT NULL CHECK(kind IN ('note','task','assistant')),title text NOT NULL,
 message_ids uuid[] NOT NULL,signature text NOT NULL,recipient_names jsonb NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','declined','committed')),result_id uuid,created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours'
);
CREATE TABLE social_transfer_authors(transfer_id uuid REFERENCES social_transfers(id),actor uuid REFERENCES users(id),consented boolean NOT NULL DEFAULT false,PRIMARY KEY(transfer_id,actor));
`;
