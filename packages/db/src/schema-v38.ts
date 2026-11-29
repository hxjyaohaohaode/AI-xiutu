/** Communication is independent of space membership. Actor-specific visibility is
 * checked for lists, direct links, references and attachment downloads alike. */
export const schemaV38Sql = `
CREATE TABLE creator_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE DEFAULT substr(replace(gen_random_uuid()::text,'-',''),1,16),
  bio text NOT NULL DEFAULT '', skills text NOT NULL DEFAULT '', cooperation text NOT NULL DEFAULT '',
  discoverable boolean NOT NULL DEFAULT true, requests_open boolean NOT NULL DEFAULT false,
  bio_scope text NOT NULL DEFAULT 'public', work_scope text NOT NULL DEFAULT 'public',
  circles_scope text NOT NULL DEFAULT 'self', moment_days int NOT NULL DEFAULT 0 CHECK(moment_days IN (0,3,180)),
  avatar_id uuid, cover_id uuid, version int NOT NULL DEFAULT 1
);
CREATE TABLE social_blocks (actor uuid REFERENCES users(id) ON DELETE CASCADE, target uuid REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(actor,target), CHECK(actor<>target));
CREATE TABLE creator_follows (actor uuid REFERENCES users(id) ON DELETE CASCADE, target uuid REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(actor,target), CHECK(actor<>target));
CREATE TABLE social_pairs (
  lo uuid REFERENCES users(id) ON DELETE CASCADE, hi uuid REFERENCES users(id) ON DELETE CASCADE,
  friends boolean NOT NULL DEFAULT false, messages_allowed boolean NOT NULL DEFAULT false,
  PRIMARY KEY(lo,hi),CHECK(lo<hi)
);
CREATE TABLE contact_preferences (
  actor uuid REFERENCES users(id) ON DELETE CASCADE, target uuid REFERENCES users(id) ON DELETE CASCADE,
  nickname text NOT NULL DEFAULT '', tags text[] NOT NULL DEFAULT '{}', starred boolean NOT NULL DEFAULT false,
  chat_only boolean NOT NULL DEFAULT false, hide_mine boolean NOT NULL DEFAULT false, hide_theirs boolean NOT NULL DEFAULT false,
  PRIMARY KEY(actor,target), CHECK(actor<>target)
);
CREATE TABLE contact_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender uuid NOT NULL REFERENCES users(id), recipient uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK(kind IN ('friend','message')), note text NOT NULL, origin text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','declined','withdrawn','expired')),
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days', CHECK(sender<>recipient)
);
CREATE INDEX contact_requests_inbox ON contact_requests(recipient,created_at DESC);
CREATE UNIQUE INDEX contact_requests_pending ON contact_requests(least(sender,recipient),greatest(sender,recipient),kind) WHERE state='pending';
CREATE FUNCTION social_blocked(a uuid,b uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM social_blocks WHERE (actor=a AND target=b) OR (actor=b AND target=a)) $$;
CREATE FUNCTION social_friends(a uuid,b uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM social_pairs WHERE lo=least(a,b) AND hi=greatest(a,b) AND friends) AND NOT social_blocked(a,b) $$;
CREATE TABLE social_rooms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind text NOT NULL CHECK(kind IN ('dm','group','project')),
 title text NOT NULL,description text NOT NULL DEFAULT '',announcement text NOT NULL DEFAULT '',owner_id uuid NOT NULL REFERENCES users(id),
 dm_lo uuid REFERENCES users(id),dm_hi uuid REFERENCES users(id),version int NOT NULL DEFAULT 1,
 seq int NOT NULL DEFAULT 0,closed_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),
 pending_owner uuid REFERENCES users(id), avatar_id uuid,
 UNIQUE(dm_lo,dm_hi),CHECK((kind='dm' AND dm_lo<dm_hi AND dm_lo IS NOT NULL AND dm_hi IS NOT NULL) OR (kind<>'dm' AND dm_lo IS NULL AND dm_hi IS NULL))
);
CREATE TABLE social_room_members (
 room_id uuid REFERENCES social_rooms(id) ON DELETE CASCADE,user_id uuid REFERENCES users(id) ON DELETE CASCADE,
 status text NOT NULL CHECK(status IN ('invited','active','left','removed','declined')),role text NOT NULL DEFAULT 'member' CHECK(role IN ('owner','admin','member')),
 invited_by uuid REFERENCES users(id), since_seq int NOT NULL DEFAULT 0, cleared_seq int NOT NULL DEFAULT 0,
 read_seq int NOT NULL DEFAULT 0, nickname text NOT NULL DEFAULT '', pinned boolean NOT NULL DEFAULT false, muted boolean NOT NULL DEFAULT false,
 archived boolean NOT NULL DEFAULT false, quiet_start smallint, quiet_end smallint, draft text NOT NULL DEFAULT '',draft_version int NOT NULL DEFAULT 0,
 PRIMARY KEY(room_id,user_id)
);
CREATE INDEX social_member_inbox ON social_room_members(user_id,status);
CREATE TABLE social_invite_links (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),room_id uuid NOT NULL REFERENCES social_rooms(id),issuer uuid NOT NULL REFERENCES users(id),
 token_hash text NOT NULL UNIQUE,expires_at timestamptz NOT NULL,revoked_at timestamptz
);
CREATE TABLE social_uploads (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor uuid NOT NULL REFERENCES users(id),name text NOT NULL,kind text NOT NULL,
 expected_size int NOT NULL,bytes bytea NOT NULL DEFAULT ''::bytea,received int NOT NULL DEFAULT 0,ready boolean NOT NULL DEFAULT false,
 mime text NOT NULL DEFAULT 'application/octet-stream',created_at timestamptz NOT NULL DEFAULT now(),touched_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX social_upload_owner ON social_uploads(actor,touched_at);
CREATE TABLE social_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),room_id uuid NOT NULL REFERENCES social_rooms(id),seq int NOT NULL,
 sender uuid NOT NULL REFERENCES users(id),client_key uuid NOT NULL,request_hash text NOT NULL,
 body text NOT NULL,format text NOT NULL DEFAULT 'text',reply_to uuid REFERENCES social_messages(id),mentions uuid[] NOT NULL DEFAULT '{}',
 everyone boolean NOT NULL DEFAULT false,attachment uuid REFERENCES social_uploads(id),reference jsonb,
 version int NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now(),edited_at timestamptz,withdrawn_at timestamptz,
 UNIQUE(room_id,seq),UNIQUE(room_id,sender,client_key)
);
CREATE INDEX social_message_date ON social_messages(room_id,created_at,seq);
CREATE TABLE creative_circles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid NOT NULL REFERENCES users(id),name text NOT NULL,description text NOT NULL DEFAULT '',
 rules text NOT NULL DEFAULT '',join_policy text NOT NULL CHECK(join_policy IN ('open','approval','invite')), discoverable boolean NOT NULL DEFAULT true,
 pending_owner uuid REFERENCES users(id),version int NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE circle_members (
 circle_id uuid REFERENCES creative_circles(id) ON DELETE CASCADE,user_id uuid REFERENCES users(id),
 state text NOT NULL CHECK(state IN ('pending','invited','active','removed','left')),role text NOT NULL DEFAULT 'member' CHECK(role IN ('owner','moderator','member')),
 muted boolean NOT NULL DEFAULT false,reason text NOT NULL DEFAULT '', PRIMARY KEY(circle_id,user_id)
);
CREATE TABLE community_posts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),author uuid NOT NULL REFERENCES users(id),kind text NOT NULL CHECK(kind IN ('moment','work','topic')),
 title text NOT NULL,body text NOT NULL, tags text[] NOT NULL DEFAULT '{}', audience text NOT NULL CHECK(audience IN ('self','public','friends','selected','circle')),
 included uuid[] NOT NULL DEFAULT '{}',excluded uuid[] NOT NULL DEFAULT '{}',circle_id uuid REFERENCES creative_circles(id),media uuid[] NOT NULL DEFAULT '{}',
 source jsonb, comments text NOT NULL CHECK(comments IN ('readers','friends','closed')),
 state text NOT NULL CHECK(state IN ('draft','published','withdrawn')),moderated boolean NOT NULL DEFAULT false,
 pinned boolean NOT NULL DEFAULT false,featured boolean NOT NULL DEFAULT false,feature_reason text NOT NULL DEFAULT '',
 version int NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),published_at timestamptz,
 request_key uuid NOT NULL,request_hash text NOT NULL, UNIQUE(author,request_key)
);
CREATE INDEX community_timeline ON community_posts(published_at DESC,id DESC) WHERE state='published';
CREATE TABLE community_comments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),post_id uuid NOT NULL REFERENCES community_posts(id),author uuid NOT NULL REFERENCES users(id),
 parent uuid REFERENCES community_comments(id),body text NOT NULL,deleted boolean NOT NULL DEFAULT false,moderated boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),client_key uuid NOT NULL,UNIQUE(post_id,author,client_key)
);
CREATE INDEX community_comment_post ON community_comments(post_id,created_at);
CREATE TABLE community_reactions (
 post_id uuid REFERENCES community_posts(id),actor uuid REFERENCES users(id),kind text NOT NULL CHECK(kind IN ('like','bookmark','subscribe')),
 PRIMARY KEY(post_id,actor,kind)
);
CREATE TABLE profile_works (actor uuid REFERENCES users(id),post_id uuid REFERENCES community_posts(id),position int NOT NULL,PRIMARY KEY(actor,post_id));
CREATE TABLE discovery_hidden (actor uuid REFERENCES users(id),kind text NOT NULL CHECK(kind IN ('post','author','tag')),value text NOT NULL,PRIMARY KEY(actor,kind,value));
CREATE TABLE community_preferences (actor uuid PRIMARY KEY REFERENCES users(id),personalized boolean NOT NULL DEFAULT true,frequency text NOT NULL DEFAULT 'mentions');
CREATE TABLE community_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),reporter uuid NOT NULL REFERENCES users(id),subject uuid NOT NULL REFERENCES users(id),
 kind text NOT NULL,target uuid NOT NULL,category text NOT NULL,reason text NOT NULL,evidence jsonb NOT NULL DEFAULT '[]',
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','dismissed','upheld','appealed','reversed','confirmed')),
 reviewer uuid REFERENCES users(id),review_reason text NOT NULL DEFAULT '',appeal text NOT NULL DEFAULT '',second_reviewer uuid REFERENCES users(id),
 review_result text NOT NULL DEFAULT '',created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION community_visible(post community_posts,viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN post.author=viewer THEN true WHEN post.state<>'published' OR post.moderated OR social_blocked(post.author,viewer)
    OR NOT EXISTS(SELECT 1 FROM users WHERE id=post.author AND status='active')
    OR viewer=ANY(post.excluded) THEN false
  WHEN post.circle_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM creative_circles c WHERE c.id=post.circle_id AND
    ((c.discoverable AND post.audience='public') OR EXISTS(SELECT 1 FROM circle_members m WHERE m.circle_id=c.id AND m.user_id=viewer AND m.state='active'))) THEN false
  WHEN post.kind='moment' AND (NOT social_friends(post.author,viewer)
    OR EXISTS(SELECT 1 FROM contact_preferences cp WHERE (cp.actor=post.author AND cp.target=viewer AND (cp.chat_only OR cp.hide_mine))
      OR (cp.actor=viewer AND cp.target=post.author AND (cp.chat_only OR cp.hide_theirs)))
    OR EXISTS(SELECT 1 FROM creator_profiles pr WHERE pr.user_id=post.author AND pr.moment_days>0 AND post.published_at<now()-pr.moment_days*interval '1 day')) THEN false
  WHEN post.audience='public' THEN true WHEN post.audience='circle' THEN post.circle_id IS NOT NULL
  WHEN post.audience='friends' THEN social_friends(post.author,viewer)
  WHEN post.audience='selected' THEN social_friends(post.author,viewer) AND viewer=ANY(post.included)
  ELSE false END $$;
`;
