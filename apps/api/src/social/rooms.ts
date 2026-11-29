import type { Database, Queryable } from '@ai-xiutu/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hash, id, opaqueToken, requireUser, title } from '../core.js';
import {
  conflict,
  denied,
  ids,
  invisible,
  inviteMember,
  pairLock,
  param,
  reachable,
  roomAccess,
  version,
  write,
} from './access.js';

async function canDirect(tx: Queryable, actor: string, target: string) {
  await reachable(tx, actor, target);
  const { rowCount } = await tx.query('SELECT 1 WHERE social_can_message($1,$2)', [actor, target]);
  if (!rowCount) throw denied();
}
export { canDirect };
export function registerRooms(app: FastifyInstance, db: Database) {
  app.get('/v1/social/rooms', async (req) => {
    const actor = requireUser(req).id;
    return {
      items: (
        await db.query(
          `SELECT r.id,r.kind,CASE WHEN r.kind='dm' THEN coalesce(nullif(cp.nickname,''),u.display_name) ELSE r.title END AS title,
      m.status,m.role,m.pinned,m.muted,m.archived,CASE WHEN m.status='active' THEN (SELECT count(*)::int FROM social_messages x WHERE x.room_id=r.id
      AND x.seq>greatest(m.since_seq,m.cleared_seq,m.read_seq) AND x.sender<>$1 AND x.withdrawn_at IS NULL AND NOT social_blocked($1,x.sender)) ELSE 0 END unread
      FROM social_rooms r JOIN social_room_members m ON m.room_id=r.id AND m.user_id=$1
      LEFT JOIN users u ON u.id=CASE WHEN r.dm_lo=$1 THEN r.dm_hi ELSE r.dm_lo END LEFT JOIN contact_preferences cp ON cp.actor=$1 AND cp.target=u.id
      WHERE m.status IN ('active','invited') AND social_room_allowed(r.id,$1) AND r.closed_at IS NULL AND (r.kind<>'dm' OR NOT social_blocked($1,u.id))
      AND (m.status<>'invited' OR NOT social_blocked($1,m.invited_by))
      ORDER BY m.pinned DESC,coalesce((SELECT max(created_at) FROM social_messages x WHERE x.room_id=r.id AND x.seq>greatest(m.since_seq,m.cleared_seq) AND NOT social_blocked($1,x.sender)),r.created_at) DESC LIMIT 250`,
          [actor],
        )
      ).rows,
    };
  });
  app.post('/v1/social/rooms', (req) =>
    write(db, req, async (tx, actor) => {
      const b = z
        .discriminatedUnion('kind', [
          z.object({ kind: z.literal('dm'), target: id }),
          z.object({ kind: z.literal('group'), title, members: ids }),
        ])
        .parse(req.body);
      if (b.kind === 'dm') {
        await pairLock(tx, actor, b.target);
        await canDirect(tx, actor, b.target);
        const room = (
          await tx.query(
            `INSERT INTO social_rooms(kind,title,owner_id,dm_lo,dm_hi) VALUES('dm','',$1,least($1::uuid,$2::uuid),greatest($1,$2))
        ON CONFLICT(dm_lo,dm_hi) DO UPDATE SET dm_lo=excluded.dm_lo RETURNING id`,
            [actor, b.target],
          )
        ).rows[0]!;
        await tx.query(
          "INSERT INTO social_room_members(room_id,user_id,status) SELECT $1,x,'active' FROM unnest($2::uuid[]) x ON CONFLICT DO NOTHING",
          [room.id, [actor, b.target]],
        );
        return room;
      }
      const room = (
        await tx.query(
          "INSERT INTO social_rooms(kind,title,owner_id) VALUES('group',$1,$2) RETURNING id",
          [b.title, actor],
        )
      ).rows[0]!;
      await tx.query(
        "INSERT INTO social_room_members(room_id,user_id,status,role) VALUES($1,$2,'active','owner')",
        [room.id, actor],
      );
      for (const member of b.members) await inviteMember(tx, room.id, actor, member);
      return room;
    }),
  );
  app.get('/v1/social/rooms/:id', async (req) => {
    const actor = requireUser(req).id,
      key = param(req),
      r = await roomAccess(db, key, actor);
    const members = (
      await db.query(
        `SELECT m.user_id AS id,coalesce(nullif(m.nickname,''),u.display_name) AS name,m.role,m.status
      FROM social_room_members m JOIN users u ON u.id=m.user_id WHERE m.room_id=$1 AND (m.status='active' OR ($3 IN ('owner','admin') AND m.status='invited'))
      AND NOT social_blocked($2,u.id) ORDER BY m.role,u.display_name`,
        [key, actor, r.role],
      )
    ).rows;
    return {
      id: r.id,
      kind: r.kind,
      title: r.kind === 'dm' ? (members.find((m) => m.id !== actor)?.name ?? '') : r.title,
      description: r.description,
      announcement: r.announcement,
      members,
      version: r.version,
      role: r.role,
      seq: r.seq,
      readSeq: r.read_seq,
      draft: r.draft,
      draftVersion: r.draft_version,
      pendingOwner: r.pending_owner,
      pinned: r.pinned,
      muted: r.muted,
      archived: r.archived,
    };
  });
  app.get('/v1/social/rooms/:id/call-members', async (req) => {
    const actor = requireUser(req).id,
      key = param(req);
    await roomAccess(db, key, actor);
    const { rows } = await db.query(
      `SELECT s.id,s.name,json_agg(json_build_object('userId',u.id,'displayName',u.display_name) ORDER BY u.display_name,u.id) AS members
       FROM memberships mine JOIN spaces s ON s.id=mine.space_id AND s.kind='team'
       JOIN memberships them ON them.space_id=s.id AND them.user_id<>mine.user_id
       JOIN social_room_members peer ON peer.room_id=$1 AND peer.user_id=them.user_id AND peer.status='active'
       JOIN users u ON u.id=peer.user_id AND u.status='active'
       WHERE mine.user_id=$2 AND social_room_allowed(peer.room_id,peer.user_id)
       AND NOT social_blocked($2,peer.user_id) GROUP BY s.id,s.name ORDER BY s.name,s.id`,
      [key, actor],
    );
    return { items: rows };
  });
  app.post('/v1/social/rooms/:id/respond', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        b = z.object({ accept: z.boolean() }).parse(req.body);
      const r = (
        await tx.query(
          "SELECT r.seq,m.invited_by FROM social_rooms r JOIN social_room_members m ON m.room_id=r.id WHERE r.id=$1 AND m.user_id=$2 AND m.status='invited' AND r.closed_at IS NULL FOR UPDATE OF r,m",
          [key, actor],
        )
      ).rows[0];
      if (!r) throw invisible();
      await reachable(tx, actor, r.invited_by);
      await tx.query(
        "UPDATE social_room_members SET status=$3,since_seq=$4,read_seq=$4,cleared_seq=$4,draft='',draft_version=draft_version+1 WHERE room_id=$1 AND user_id=$2",
        [key, actor, b.accept ? 'active' : 'declined', r.seq],
      );
      return { ok: true };
    }),
  );
  app.put('/v1/social/rooms/:id/personal', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        r = await roomAccess(tx, key, actor, true);
      const b = z
        .discriminatedUnion('action', [
          z.object({
            action: z.literal('draft'),
            text: z.string().max(12000),
            expectedVersion: z.number().int().nonnegative(),
          }),
          z.object({ action: z.literal('read'), through: z.number().int().nonnegative() }),
          z.object({ action: z.literal('clear') }),
          z.object({
            action: z.literal('options'),
            pinned: z.boolean(),
            muted: z.boolean(),
            archived: z.boolean(),
            nickname: z.string().trim().max(60).optional(),
            quietStart: z.number().int().min(0).max(23).nullish(),
            quietEnd: z.number().int().min(0).max(23).nullish(),
          }),
        ])
        .parse(req.body);
      if (b.action === 'draft') {
        if (r.draft_version !== b.expectedVersion) throw conflict('另一台设备已更新草稿');
        return (
          await tx.query(
            'UPDATE social_room_members SET draft=$3,draft_version=draft_version+1 WHERE room_id=$1 AND user_id=$2 RETURNING draft_version AS version',
            [key, actor, b.text],
          )
        ).rows[0];
      }
      if (b.action === 'read')
        await tx.query(
          'UPDATE social_room_members SET read_seq=greatest(read_seq,$3) WHERE room_id=$1 AND user_id=$2',
          [key, actor, Math.min(r.seq, b.through)],
        );
      if (b.action === 'clear')
        await tx.query(
          "UPDATE social_room_members SET cleared_seq=$3,read_seq=$3,draft='',draft_version=draft_version+1 WHERE room_id=$1 AND user_id=$2",
          [key, actor, r.seq],
        );
      if (b.action === 'options')
        await tx.query(
          'UPDATE social_room_members SET pinned=$3,muted=$4,archived=$5,nickname=coalesce($6,nickname),quiet_start=$7,quiet_end=$8 WHERE room_id=$1 AND user_id=$2',
          [
            key,
            actor,
            b.pinned,
            b.muted,
            b.archived,
            b.nickname ?? null,
            b.quietStart ?? null,
            b.quietEnd ?? null,
          ],
        );
      return { ok: true };
    }),
  );
  app.post('/v1/social/rooms/:id/manage', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        r = await roomAccess(tx, key, actor, true);
      if (r.kind !== 'group') throw denied();
      const b = z
        .discriminatedUnion('action', [
          z.object({ action: z.literal('invite'), members: ids }),
          z.object({
            action: z.literal('metadata'),
            title,
            description: z.string().max(800),
            announcement: z.string().max(2000),
            expectedVersion: version,
          }),
          z.object({ action: z.literal('role'), target: id, role: z.enum(['admin', 'member']) }),
          z.object({ action: z.literal('remove'), target: id }),
          z.object({ action: z.literal('transfer'), target: id }),
          z.object({ action: z.literal('accept-owner') }),
          z.object({ action: z.literal('leave') }),
          z.object({ action: z.literal('close') }),
        ])
        .parse(req.body);
      if (b.action === 'accept-owner') {
        if (r.pending_owner !== actor) throw denied();
        await tx.query(
          "UPDATE social_room_members SET role=CASE WHEN user_id=$2 THEN 'owner' ELSE 'admin' END WHERE room_id=$1 AND user_id IN ($2,$3)",
          [key, actor, r.owner_id],
        );
        await tx.query(
          'UPDATE social_rooms SET owner_id=$2,pending_owner=NULL,version=version+1 WHERE id=$1',
          [key, actor],
        );
      } else if (b.action === 'leave') {
        if (r.owner_id === actor) throw conflict('请先转让群主或解散群聊');
        await tx.query(
          "UPDATE social_room_members SET status='left' WHERE room_id=$1 AND user_id=$2",
          [key, actor],
        );
        await tx.query(
          'UPDATE social_rooms SET pending_owner=NULL WHERE id=$1 AND pending_owner=$2',
          [key, actor],
        );
      } else {
        if (!['owner', 'admin'].includes(r.role)) throw denied();
        if (b.action === 'invite') {
          for (const member of b.members) await inviteMember(tx, key, actor, member);
        }
        if (b.action === 'metadata') {
          if (b.expectedVersion !== r.version) throw conflict('群资料已更新');
          await tx.query(
            'UPDATE social_rooms SET title=$2,description=$3,announcement=$4,version=version+1 WHERE id=$1',
            [key, b.title, b.description, b.announcement],
          );
        }
        if (b.action === 'close') {
          if (r.role !== 'owner') throw denied();
          await tx.query('UPDATE social_rooms SET closed_at=now() WHERE id=$1', [key]);
        }
        if (b.action === 'role' || b.action === 'remove' || b.action === 'transfer') {
          const target = (
            await tx.query(
              "SELECT role FROM social_room_members WHERE room_id=$1 AND user_id=$2 AND status='active'",
              [key, b.target],
            )
          ).rows[0];
          if (
            !target ||
            b.target === actor ||
            target.role === 'owner' ||
            (r.role !== 'owner' && (b.action !== 'remove' || target.role !== 'member'))
          )
            throw denied();
          if (b.action === 'remove') {
            await tx.query(
              "UPDATE social_room_members SET status='removed' WHERE room_id=$1 AND user_id=$2",
              [key, b.target],
            );
            await tx.query(
              'UPDATE social_rooms SET pending_owner=NULL WHERE id=$1 AND pending_owner=$2',
              [key, b.target],
            );
          }
          if (b.action === 'transfer')
            await tx.query('UPDATE social_rooms SET pending_owner=$2 WHERE id=$1', [key, b.target]);
          if (b.action === 'role')
            await tx.query(
              'UPDATE social_room_members SET role=$3 WHERE room_id=$1 AND user_id=$2',
              [key, b.target, b.role],
            );
        }
      }
      return { ok: true };
    }),
  );
  app.post('/v1/social/rooms/:id/links', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        r = await roomAccess(tx, key, actor, true);
      if (r.kind !== 'group' || r.role === 'member') throw denied();
      const token = opaqueToken();
      const row = (
        await tx.query(
          "INSERT INTO social_invite_links(room_id,issuer,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '24 hours') RETURNING id,expires_at",
          [key, actor, hash(token)],
        )
      ).rows[0];
      return { ...row, token };
    }),
  );
  app.delete('/v1/social/rooms/:id/links/:link', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        r = await roomAccess(tx, key, actor, true);
      if (r.role === 'member') throw denied();
      await tx.query('UPDATE social_invite_links SET revoked_at=now() WHERE id=$1 AND room_id=$2', [
        param(req, 'link'),
        key,
      ]);
      return { ok: true };
    }),
  );
  for (const preview of [true, false])
    app.post(preview ? '/v1/social/invitation-preview' : '/v1/social/join-link', (req) =>
      write(db, req, async (tx, actor) => {
        const token = z
          .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
          .parse(req.body).token;
        const row = (
          await tx.query(
            `SELECT l.room_id,r.seq,r.title,u.display_name AS inviter,l.expires_at FROM social_invite_links l JOIN social_rooms r ON r.id=l.room_id JOIN users u ON u.id=l.issuer AND u.status='active'
      JOIN social_room_members i ON i.room_id=r.id AND i.user_id=l.issuer AND i.status='active' AND i.role IN ('owner','admin')
      WHERE l.token_hash=$1 AND l.revoked_at IS NULL AND l.expires_at>now() AND r.closed_at IS NULL AND NOT social_blocked($2,l.issuer) AND NOT social_blocked($2,r.owner_id)
      FOR UPDATE OF r,l`,
            [hash(token), actor],
          )
        ).rows[0];
        if (!row) throw invisible();
        if (preview) {
          const removed = await tx.query(
            "SELECT 1 FROM social_room_members WHERE room_id=$1 AND user_id=$2 AND status='removed'",
            [row.room_id, actor],
          );
          if (removed.rowCount) throw invisible();
          return { title: row.title, inviter: row.inviter, expiresAt: row.expires_at };
        }
        const result = await tx.query(
          `INSERT INTO social_room_members(room_id,user_id,status,since_seq,cleared_seq,read_seq) VALUES($1,$2,'active',$3,$3,$3)
      ON CONFLICT(room_id,user_id) DO UPDATE SET status='active',since_seq=excluded.since_seq,cleared_seq=excluded.cleared_seq,read_seq=excluded.read_seq,
      draft='',draft_version=social_room_members.draft_version+1 WHERE social_room_members.status IN ('invited','left','declined') RETURNING room_id`,
          [row.room_id, actor, row.seq],
        );
        if (!result.rowCount) await roomAccess(tx, row.room_id, actor);
        return { id: row.room_id };
      }),
    );
}
