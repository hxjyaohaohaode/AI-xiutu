import type { Database } from '@ai-xiutu/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { id, requireUser, title } from '../core.js';
import {
  conflict,
  denied,
  invisible,
  param,
  reachable,
  version,
  visiblePost,
  write,
} from './access.js';

const fields = z.object({
  name: title,
  description: z.string().trim().max(600),
  rules: z.string().trim().max(2000),
  joinPolicy: z.enum(['open', 'approval', 'invite']),
  discoverable: z.boolean(),
});
export function registerCircles(app: FastifyInstance, db: Database) {
  app.get('/v1/social/circles', async (req) => {
    const actor = req.currentUser?.id ?? null,
      q = z.object({ q: z.string().max(100).default('') }).parse(req.query).q;
    return {
      items: (
        await db.query(
          `SELECT c.id,c.name,c.description,c.rules,c.join_policy,c.discoverable,c.version,c.pending_owner,m.role,m.state,m.muted,
      (SELECT count(*)::int FROM circle_members n WHERE n.circle_id=c.id AND n.state='active') AS members
      FROM creative_circles c LEFT JOIN circle_members m ON m.circle_id=c.id AND m.user_id=$1
      WHERE (c.discoverable OR m.state IN ('active','invited','pending')) AND NOT social_blocked(c.owner_id,$1)
      AND (strpos(lower(c.name||' '||c.description),lower($2))>0 OR c.id::text=$2) ORDER BY c.created_at DESC,c.id LIMIT 100`,
          [actor, q],
        )
      ).rows,
    };
  });
  app.post('/v1/social/circles', (req) =>
    write(db, req, async (tx, actor) => {
      const b = fields.parse(req.body),
        row = (
          await tx.query(
            'INSERT INTO creative_circles(owner_id,name,description,rules,join_policy,discoverable) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
            [actor, b.name, b.description, b.rules, b.joinPolicy, b.discoverable],
          )
        ).rows[0]!;
      await tx.query(
        "INSERT INTO circle_members(circle_id,user_id,state,role) VALUES($1,$2,'active','owner')",
        [row.id, actor],
      );
      return row;
    }),
  );
  app.get('/v1/social/circles/:id/members', async (req) => {
    const actor = requireUser(req).id,
      key = param(req);
    const me = (
      await db.query(
        "SELECT role FROM circle_members WHERE circle_id=$1 AND user_id=$2 AND state='active'",
        [key, actor],
      )
    ).rows[0];
    if (!me) throw invisible();
    return {
      items: (
        await db.query(
          `SELECT m.user_id AS id,u.display_name,m.role,m.state,m.muted,m.reason FROM circle_members m JOIN users u ON u.id=m.user_id WHERE m.circle_id=$1
      AND (m.state='active' OR ($2<>'member' AND m.state IN ('invited','pending'))) AND NOT social_blocked(m.user_id,$3) ORDER BY u.display_name,u.id LIMIT 200`,
          [key, me.role, actor],
        )
      ).rows,
    };
  });
  app.post('/v1/social/circles/:id/manage', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        b = z
          .discriminatedUnion('action', [
            z.object({ action: z.literal('join') }),
            z.object({ action: z.literal('leave') }),
            z.object({ action: z.literal('update'), ...fields.shape, expectedVersion: version }),
            z.object({
              action: z.literal('member'),
              target: id,
              change: z.enum([
                'invite',
                'accept',
                'decline',
                'remove',
                'mute',
                'unmute',
                'moderator',
                'member',
                'transfer',
              ]),
              reason: z.string().trim().max(300).default(''),
            }),
            z.object({
              action: z.literal('curate'),
              post: id,
              pin: z.boolean(),
              feature: z.boolean(),
              reason: z.string().trim().max(300),
            }),
            z.object({ action: z.literal('accept-owner') }),
          ])
          .parse(req.body);
      const c = (
        await tx.query(
          'SELECT * FROM creative_circles WHERE id=$1 AND NOT social_blocked(owner_id,$2) FOR UPDATE',
          [key, actor],
        )
      ).rows[0];
      if (!c) throw invisible();
      const me = (
        await tx.query('SELECT * FROM circle_members WHERE circle_id=$1 AND user_id=$2', [
          key,
          actor,
        ])
      ).rows[0];
      if (b.action === 'join') {
        if (!c.discoverable && !me) throw invisible();
        if (me?.state === 'active') return { state: 'active' };
        if (me?.state === 'removed' || (c.join_policy === 'invite' && me?.state !== 'invited'))
          throw denied();
        const state = me?.state === 'invited' || c.join_policy === 'open' ? 'active' : 'pending';
        await tx.query(
          "INSERT INTO circle_members(circle_id,user_id,state) VALUES($1,$2,$3) ON CONFLICT(circle_id,user_id) DO UPDATE SET state=excluded.state,role='member',muted=false,reason='' ",
          [key, actor, state],
        );
        return { state };
      }
      if (b.action === 'leave') {
        if (!me || me.role === 'owner') throw denied();
        await tx.query(
          "UPDATE circle_members SET state='left',role='member' WHERE circle_id=$1 AND user_id=$2",
          [key, actor],
        );
        await tx.query(
          'UPDATE creative_circles SET pending_owner=NULL WHERE id=$1 AND pending_owner=$2',
          [key, actor],
        );
        return { ok: true };
      }
      if (me?.state !== 'active') throw invisible();
      if (b.action === 'accept-owner') {
        if (c.pending_owner !== actor) throw denied();
        await tx.query(
          "UPDATE circle_members SET role=CASE WHEN user_id=$2 THEN 'owner' ELSE 'moderator' END WHERE circle_id=$1 AND user_id IN ($2,$3)",
          [key, actor, c.owner_id],
        );
        await tx.query(
          'UPDATE creative_circles SET owner_id=$2,pending_owner=NULL,version=version+1 WHERE id=$1',
          [key, actor],
        );
        return { ok: true };
      }
      if (me.role === 'member') throw denied();
      if (b.action === 'update') {
        if (me.role !== 'owner') throw denied();
        if (c.version !== b.expectedVersion) throw conflict('社群资料已更新');
        await tx.query(
          'UPDATE creative_circles SET name=$2,description=$3,rules=$4,join_policy=$5,discoverable=$6,version=version+1 WHERE id=$1',
          [key, b.name, b.description, b.rules, b.joinPolicy, b.discoverable],
        );
      }
      if (b.action === 'curate') {
        const p = await visiblePost(tx, b.post, actor, true);
        if (p.circle_id !== key || p.state !== 'published') throw invisible();
        await tx.query(
          'UPDATE community_posts SET pinned=$2,featured=$3,feature_reason=$4,version=version+1 WHERE id=$1',
          [b.post, b.pin, b.feature, b.reason],
        );
      }
      if (b.action === 'member') {
        if (b.target === actor || b.target === c.owner_id) throw denied();
        await reachable(tx, actor, b.target);
        const member = (
          await tx.query(
            'SELECT state,role FROM circle_members WHERE circle_id=$1 AND user_id=$2',
            [key, b.target],
          )
        ).rows[0];
        if (b.change === 'invite') {
          await tx.query(
            "INSERT INTO circle_members(circle_id,user_id,state) VALUES($1,$2,'invited') ON CONFLICT(circle_id,user_id) DO UPDATE SET state='invited',role='member',muted=false WHERE circle_members.state IN ('left','removed')",
            [key, b.target],
          );
        } else if (b.change === 'accept' || b.change === 'decline') {
          if (member?.state !== 'pending') throw conflict('申请状态已变更');
          await tx.query(
            'UPDATE circle_members SET state=$3,reason=$4 WHERE circle_id=$1 AND user_id=$2',
            [key, b.target, b.change === 'accept' ? 'active' : 'left', b.reason],
          );
        } else {
          if (
            member?.state !== 'active' ||
            (me.role !== 'owner' &&
              (member.role !== 'member' || ['moderator', 'member', 'transfer'].includes(b.change)))
          )
            throw denied();
          if (b.change === 'transfer')
            await tx.query('UPDATE creative_circles SET pending_owner=$2 WHERE id=$1', [
              key,
              b.target,
            ]);
          if (b.change === 'mute' || b.change === 'unmute')
            await tx.query(
              'UPDATE circle_members SET muted=$3,reason=$4 WHERE circle_id=$1 AND user_id=$2',
              [key, b.target, b.change === 'mute', b.reason],
            );
          if (b.change === 'moderator' || b.change === 'member')
            await tx.query('UPDATE circle_members SET role=$3 WHERE circle_id=$1 AND user_id=$2', [
              key,
              b.target,
              b.change,
            ]);
          if (b.change === 'remove') {
            await tx.query(
              "UPDATE circle_members SET state='removed',reason=$3 WHERE circle_id=$1 AND user_id=$2",
              [key, b.target, b.reason],
            );
            await tx.query(
              'UPDATE creative_circles SET pending_owner=NULL WHERE id=$1 AND pending_owner=$2',
              [key, b.target],
            );
          }
        }
      }
      return { ok: true };
    }),
  );
}
