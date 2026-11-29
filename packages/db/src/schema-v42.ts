export const schemaV42Sql = `
ALTER TABLE creator_profiles ADD COLUMN team_direct boolean NOT NULL DEFAULT false;
CREATE FUNCTION social_can_message(a uuid,b uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT a IS NOT NULL AND b IS NOT NULL AND a<>b AND NOT social_blocked(a,b) AND (
    EXISTS(SELECT 1 FROM social_pairs WHERE lo=least(a,b) AND hi=greatest(a,b) AND (friends OR messages_allowed))
    OR (
      EXISTS(SELECT 1 FROM creator_profiles p JOIN creator_profiles q ON q.user_id=b
        WHERE p.user_id=a AND p.team_direct AND q.team_direct)
      AND EXISTS(SELECT 1 FROM memberships m JOIN memberships n USING(space_id) JOIN spaces s ON s.id=m.space_id
        WHERE s.kind='team' AND m.user_id=a AND n.user_id=b)
      AND NOT EXISTS(SELECT 1 FROM contact_requests r WHERE r.kind='friend' AND r.state='accepted'
        AND r.sender IN (a,b) AND r.recipient IN (a,b))
    )
  )
$$;
`;
