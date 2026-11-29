import type { Database, Queryable } from '@ai-xiutu/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { id, requireUser } from '../core.js';
import {
  conflict,
  denied,
  invisible,
  pairLock,
  param,
  reachable,
  tags,
  version,
  write,
} from './access.js';

const scope = z.enum(['self', 'friends', 'public']);
const profile = z.object({
  expectedVersion: version,
  bio: z.string().trim().max(600),
  skills: z.string().trim().max(300),
  cooperation: z.string().trim().max(300),
  discoverable: z.boolean(),
  requestsOpen: z.boolean(),
  bioScope: scope,
  workScope: scope,
  circlesScope: scope,
  momentDays: z.union([z.literal(0), z.literal(3), z.literal(180)]),
});
async function accept(tx: Queryable, sender: string, recipient: string, kind: string) {
  await tx.query(
    `INSERT INTO social_pairs(lo,hi,friends,messages_allowed) VALUES(least($1::uuid,$2::uuid),greatest($1,$2),$3,true)
    ON CONFLICT(lo,hi) DO UPDATE SET friends=social_pairs.friends OR excluded.friends,messages_allowed=true`,
    [sender, recipient, kind === 'friend'],
  );
}
export function registerContacts(app: FastifyInstance, db: Database) {
  app.get('/v1/social/me', async (req) => {
    const actor = requireUser(req).id;
    await db.query('INSERT INTO creator_profiles(user_id) VALUES($1) ON CONFLICT DO NOTHING', [
      actor,
    ]);
    const { rows } = await db.query(
      `SELECT p.*,u.display_name FROM creator_profiles p JOIN users u ON u.id=p.user_id WHERE p.user_id=$1`,
      [actor],
    );
    return rows[0];
  });
  app.put('/v1/social/me', (req) =>
    write(db, req, async (tx, actor) => {
      const b = profile.parse(req.body);
      await tx.query('INSERT INTO creator_profiles(user_id) VALUES($1) ON CONFLICT DO NOTHING', [
        actor,
      ]);
      const { rows } = await tx.query(
        `UPDATE creator_profiles SET bio=$2,skills=$3,cooperation=$4,discoverable=$5,requests_open=$6,
      bio_scope=$7,work_scope=$8,circles_scope=$9,moment_days=$10,version=version+1 WHERE user_id=$1 AND version=$11 RETURNING version`,
        [
          actor,
          b.bio,
          b.skills,
          b.cooperation,
          b.discoverable,
          b.requestsOpen,
          b.bioScope,
          b.workScope,
          b.circlesScope,
          b.momentDays,
          b.expectedVersion,
        ],
      );
      if (!rows[0]) throw conflict('个人主页已改变，请重新载入');
      return rows[0];
    }),
  );
  app.get('/v1/social/people', async (req) => {
    const actor = requireUser(req).id,
      q = z.object({ q: z.string().trim().min(1).max(100) }).parse(req.query).q;
    return {
      items: (
        await db.query(
          `SELECT u.id,u.display_name,p.code,social_friends($1,u.id) AS friends FROM users u
      LEFT JOIN creator_profiles p ON p.user_id=u.id WHERE u.status='active' AND u.id<>$1 AND NOT social_blocked($1,u.id)
      AND (coalesce(p.discoverable,true) OR social_friends($1,u.id)) AND (p.code=$2 OR strpos(lower(u.display_name),lower($2))>0)
      ORDER BY p.code=$2 DESC NULLS LAST,u.display_name,u.id LIMIT 40`,
          [actor, q],
        )
      ).rows,
    };
  });
  app.get('/v1/social/people/:id', async (req) => {
    const actor = req.currentUser?.id ?? null,
      target = param(req);
    const { rows } = await db.query(
      `SELECT u.id,u.display_name,p.code,p.avatar_id IS NOT NULL AS has_avatar,p.bio,p.skills,p.cooperation,p.bio_scope,p.work_scope,p.circles_scope,
      (EXISTS(SELECT 1 FROM social_pairs s WHERE s.lo=least(u.id,$1) AND s.hi=greatest(u.id,$1) AND (s.friends OR s.messages_allowed)) OR (EXISTS(SELECT 1 FROM memberships a JOIN memberships b USING(space_id) JOIN spaces sp ON sp.id=a.space_id AND sp.kind='team' WHERE a.user_id=$1 AND b.user_id=u.id) AND NOT EXISTS(SELECT 1 FROM contact_requests k WHERE k.kind='friend' AND k.state='accepted' AND k.sender IN (u.id,$1) AND k.recipient IN (u.id,$1)))) AS can_message,
      coalesce(p.requests_open,false) AS requests_open,social_friends(u.id,$1) AS friends,
      EXISTS(SELECT 1 FROM creator_follows WHERE actor=$1 AND target=u.id) AS following
      FROM users u LEFT JOIN creator_profiles p ON p.user_id=u.id WHERE u.id=$2 AND u.status='active' AND NOT social_blocked(u.id,$1)
      AND (coalesce(p.discoverable,true) OR u.id=$1 OR social_friends(u.id,$1))`,
      [actor, target],
    );
    const p = rows[0];
    if (!p) throw invisible();
    const allowed = (v: string | null) =>
      target === actor || v === 'public' || (v === 'friends' && p.friends);
    const works = allowed(p.work_scope)
      ? (
          await db.query(
            `SELECT w.id,w.title FROM community_posts w JOIN profile_works o ON o.actor=w.author AND o.post_id=w.id
      WHERE w.author=$2 AND w.kind='work' AND w.state='published' AND community_visible(w,$1) ORDER BY o.position NULLS LAST,w.published_at DESC LIMIT 50`,
            [actor, target],
          )
        ).rows
      : [];
    const circles = allowed(p.circles_scope)
      ? (
          await db.query(
            `SELECT c.id,c.name FROM creative_circles c JOIN circle_members m ON m.circle_id=c.id AND m.user_id=$2 AND m.state='active'
      WHERE c.discoverable OR EXISTS(SELECT 1 FROM circle_members v WHERE v.circle_id=c.id AND v.user_id=$1 AND v.state='active') ORDER BY c.name LIMIT 50`,
            [actor, target],
          )
        ).rows
      : [];
    return {
      id: target,
      display_name: p.display_name,
      code: p.code,
      has_avatar: p.has_avatar,
      friends: p.friends,
      following: p.following,
      can_message: p.can_message,
      requests_open: p.requests_open,
      ...(allowed(p.bio_scope) ? { bio: p.bio, skills: p.skills, cooperation: p.cooperation } : {}),
      works,
      circles,
    };
  });
  app.get('/v1/social/contacts', async (req) => {
    const actor = requireUser(req).id;
    const { rows } = await db.query(
      `SELECT u.id,u.display_name,coalesce(cp.nickname,'') AS nickname,coalesce(cp.tags,'{}') AS tags,
      coalesce(cp.starred,false) AS starred,coalesce(cp.chat_only,false) AS chat_only,coalesce(cp.hide_mine,false) AS hide_mine,coalesce(cp.hide_theirs,false) AS hide_theirs
      FROM social_pairs s JOIN users u ON u.id=CASE WHEN s.lo=$1 THEN s.hi ELSE s.lo END LEFT JOIN contact_preferences cp ON cp.actor=$1 AND cp.target=u.id
      WHERE $1 IN (s.lo,s.hi) AND s.friends AND u.status='active' AND NOT social_blocked($1,u.id) ORDER BY starred DESC,nickname,u.display_name,u.id`,
      [actor],
    );
    const requests = (
      await db.query(
        `SELECT r.id,r.kind,r.note,r.origin,CASE WHEN r.state='pending' AND r.expires_at<=now() THEN 'expired' ELSE r.state END AS state,
      r.sender=$1 AS outgoing,u.id AS peer,u.display_name,r.created_at FROM contact_requests r JOIN users u ON u.id=CASE WHEN r.sender=$1 THEN r.recipient ELSE r.sender END
      WHERE $1 IN (r.sender,r.recipient) AND NOT social_blocked($1,u.id) ORDER BY r.created_at DESC LIMIT 100`,
        [actor],
      )
    ).rows;
    const blocks = (
      await db.query(
        'SELECT u.id,u.display_name FROM social_blocks b JOIN users u ON u.id=b.target WHERE b.actor=$1 ORDER BY u.display_name',
        [actor],
      )
    ).rows;
    return { items: rows, requests, blocks };
  });
  app.post('/v1/social/requests', (req) =>
    write(db, req, async (tx, actor) => {
      const b = z
        .object({
          target: id,
          kind: z.enum(['friend', 'message']),
          note: z.string().trim().max(200).default(''),
          origin: z.enum(['card', 'search', 'group', 'work', 'project']).default('card'),
        })
        .parse(req.body);
      await pairLock(tx, actor, b.target);
      await reachable(tx, actor, b.target);
      if (
        b.kind === 'message' &&
        !(
          await tx.query('SELECT 1 FROM creator_profiles WHERE user_id=$1 AND requests_open', [
            b.target,
          ])
        ).rowCount
      )
        throw denied();
      const relation = (
        await tx.query(
          'SELECT friends,messages_allowed FROM social_pairs WHERE lo=least($1::uuid,$2::uuid) AND hi=greatest($1,$2)',
          [actor, b.target],
        )
      ).rows[0];
      if (relation?.[b.kind === 'friend' ? 'friends' : 'messages_allowed'])
        return { state: 'accepted' };
      await tx.query(
        "UPDATE contact_requests SET state='expired' WHERE state='pending' AND expires_at<=now() AND sender IN ($1,$2) AND recipient IN ($1,$2)",
        [actor, b.target],
      );
      const prior = (
        await tx.query(
          "SELECT * FROM contact_requests WHERE state='pending' AND sender IN ($1,$2) AND recipient IN ($1,$2) AND kind=$3 FOR UPDATE",
          [actor, b.target, b.kind],
        )
      ).rows[0];
      if (prior) {
        if (prior.sender === actor) return { id: prior.id, state: 'pending' };
        await accept(tx, actor, b.target, b.kind);
        await tx.query("UPDATE contact_requests SET state='accepted' WHERE id=$1", [prior.id]);
        return { id: prior.id, state: 'accepted' };
      }
      const { rows } = await tx.query(
        'INSERT INTO contact_requests(sender,recipient,kind,note,origin) VALUES($1,$2,$3,$4,$5) RETURNING id,state',
        [actor, b.target, b.kind, b.note, b.origin],
      );
      return rows[0];
    }),
  );
  app.post('/v1/social/requests/:id', (req) =>
    write(db, req, async (tx, actor) => {
      const action = z
          .object({ action: z.enum(['accept', 'decline', 'withdraw']) })
          .parse(req.body).action,
        key = param(req);
      const prior = (
        await tx.query('SELECT * FROM contact_requests WHERE id=$1 AND $2 IN (sender,recipient)', [
          key,
          actor,
        ])
      ).rows[0];
      if (!prior) throw invisible();
      await pairLock(tx, prior.sender, prior.recipient);
      const peer = actor === prior.sender ? prior.recipient : prior.sender;
      await reachable(tx, actor, peer);
      if ((action === 'withdraw') !== (actor === prior.sender)) throw denied();
      const state = { accept: 'accepted', decline: 'declined', withdraw: 'withdrawn' }[action];
      const result = await tx.query(
        "UPDATE contact_requests SET state=$2 WHERE id=$1 AND state='pending' AND expires_at>now() RETURNING id",
        [key, state],
      );
      if (!result.rowCount) {
        if (
          (await tx.query('SELECT state FROM contact_requests WHERE id=$1', [key])).rows[0]
            ?.state === state
        )
          return { state };
        throw conflict('该申请已失效');
      }
      if (action === 'accept') await accept(tx, prior.sender, prior.recipient, prior.kind);
      return { state };
    }),
  );
  app.put('/v1/social/contacts/:id', (req) =>
    write(db, req, async (tx, actor) => {
      const target = param(req),
        b = z
          .object({
            nickname: z.string().trim().max(80),
            tags,
            starred: z.boolean(),
            chatOnly: z.boolean(),
            hideMine: z.boolean(),
            hideTheirs: z.boolean(),
          })
          .parse(req.body);
      await pairLock(tx, actor, target);
      if (!(await tx.query('SELECT 1 WHERE social_friends($1,$2)', [actor, target])).rowCount)
        throw invisible();
      await tx.query(
        `INSERT INTO contact_preferences(actor,target,nickname,tags,starred,chat_only,hide_mine,hide_theirs) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT(actor,target) DO UPDATE SET nickname=excluded.nickname,tags=excluded.tags,starred=excluded.starred,chat_only=excluded.chat_only,hide_mine=excluded.hide_mine,hide_theirs=excluded.hide_theirs`,
        [actor, target, b.nickname, b.tags, b.starred, b.chatOnly, b.hideMine, b.hideTheirs],
      );
      return { ok: true };
    }),
  );
  app.put('/v1/social/people/:id/relation', (req) =>
    write(db, req, async (tx, actor) => {
      const target = param(req),
        action = z
          .object({ action: z.enum(['follow', 'unfollow', 'unfriend', 'block', 'unblock']) })
          .parse(req.body).action;
      await pairLock(tx, actor, target);
      if (action !== 'unblock') await reachable(tx, actor, target);
      if (action === 'follow')
        await tx.query('INSERT INTO creator_follows VALUES($1,$2) ON CONFLICT DO NOTHING', [
          actor,
          target,
        ]);
      if (action === 'unfollow')
        await tx.query('DELETE FROM creator_follows WHERE actor=$1 AND target=$2', [actor, target]);
      if (action === 'unblock')
        await tx.query('DELETE FROM social_blocks WHERE actor=$1 AND target=$2', [actor, target]);
      if (action === 'block' || action === 'unfriend') {
        await tx.query(
          'DELETE FROM social_pairs WHERE lo=least($1::uuid,$2::uuid) AND hi=greatest($1,$2)',
          [actor, target],
        );
        await tx.query(
          'DELETE FROM contact_preferences WHERE actor IN ($1,$2) AND target IN ($1,$2)',
          [actor, target],
        );
        if (action === 'block') {
          await tx.query('INSERT INTO social_blocks VALUES($1,$2) ON CONFLICT DO NOTHING', [
            actor,
            target,
          ]);
          await tx.query(
            'DELETE FROM creator_follows WHERE actor IN ($1,$2) AND target IN ($1,$2)',
            [actor, target],
          );
          await tx.query(
            "UPDATE contact_requests SET state='withdrawn' WHERE state='pending' AND sender IN ($1,$2) AND recipient IN ($1,$2)",
            [actor, target],
          );
          await tx.query(
            "UPDATE social_room_members SET status='declined' WHERE status='invited' AND invited_by IN ($1,$2) AND user_id IN ($1,$2)",
            [actor, target],
          );
        }
      }
      return { ok: true };
    }),
  );
}
