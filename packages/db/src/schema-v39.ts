export const schemaV39Sql = `
CREATE TABLE crew_projects (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES users(id),
 title text NOT NULL, summary text NOT NULL, skills text[] NOT NULL DEFAULT '{}', location text NOT NULL DEFAULT '',
 deadline timestamptz, state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','closed','completed','withdrawn')),
 room_id uuid UNIQUE REFERENCES social_rooms(id),version integer NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE crew_roles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),crew_id uuid NOT NULL REFERENCES crew_projects(id),
 title text NOT NULL, terms text NOT NULL, seats integer NOT NULL CHECK(seats BETWEEN 1 AND 100),
 version integer NOT NULL DEFAULT 1, closed boolean NOT NULL DEFAULT false
);
CREATE TABLE crew_applications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),role_id uuid NOT NULL REFERENCES crew_roles(id),actor uuid NOT NULL REFERENCES users(id),
 statement text NOT NULL,work_id uuid REFERENCES community_posts(id),state text NOT NULL DEFAULT 'applied'
 CHECK(state IN ('applied','offered','accepted','withdrawn','declined','expired','left')),
 terms_version integer NOT NULL,expires_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX crew_one_application ON crew_applications(role_id,actor) WHERE state IN ('applied','offered','accepted');
CREATE TABLE crew_members (
 crew_id uuid REFERENCES crew_projects(id),user_id uuid REFERENCES users(id), role_id uuid REFERENCES crew_roles(id),
 active boolean NOT NULL DEFAULT true, credit text NOT NULL DEFAULT '',credit_approved boolean NOT NULL DEFAULT false,
 PRIMARY KEY(crew_id,user_id)
);
CREATE TABLE crew_file_grants (
 crew_id uuid REFERENCES crew_projects(id),document_id uuid REFERENCES documents(id),user_id uuid REFERENCES users(id),
 issuer uuid NOT NULL REFERENCES users(id),permission text NOT NULL CHECK(permission IN ('read','comment','edit')),
 PRIMARY KEY(crew_id,document_id,user_id)
);
CREATE TABLE crew_deliverables (
 crew_id uuid REFERENCES crew_projects(id),post_id uuid REFERENCES community_posts(id),proposed_by uuid NOT NULL REFERENCES users(id),
 approved boolean NOT NULL DEFAULT false,PRIMARY KEY(crew_id,post_id)
);
`;
