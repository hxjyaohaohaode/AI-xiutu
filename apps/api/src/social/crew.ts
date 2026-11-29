import type { Database, Queryable } from '@ai-xiutu/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { id, requireUser, title } from '../core.js';
import { conflict, denied, invisible, param, tags, version, visiblePost, write } from './access.js';

const roleFields = z.object({
  title,
  terms: z.string().trim().min(1).max(1200),
  seats: z.number().int().min(1).max(100),
});
export async function getCrew(tx: Queryable, key: string, actor: string | null, lock = false) {
  const c = (
    await tx.query(
      `SELECT c.*,m.active AS joined FROM crew_projects c LEFT JOIN crew_members m ON m.crew_id=c.id AND m.user_id=$2
    WHERE c.id=$1 AND NOT social_blocked(c.owner_id,$2) AND (c.state<>'withdrawn' OR c.owner_id=$2 OR m.active) ${lock ? 'FOR UPDATE OF c' : ''}`,
      [key, actor],
    )
  ).rows[0];
  if (!c) throw invisible();
  return c;
}
export function registerCrews(app: FastifyInstance, db: Database) {
  app.get('/v1/social/crews', async (req) => {
    const actor = req.currentUser?.id ?? null,
      b = z
        .object({
          q: z.string().trim().max(120).default(''),
          mine: z.enum(['yes', 'no']).default('no'),
        })
        .parse(req.query);
    return {
      items: (
        await db.query(
          `SELECT c.id,c.title,c.summary,c.skills,c.location,c.state,c.deadline,c.version,c.owner_id,u.display_name,
      (SELECT count(*)::int FROM crew_members m WHERE m.crew_id=c.id AND m.active) AS members FROM crew_projects c JOIN users u ON u.id=c.owner_id AND u.status='active'
      WHERE NOT social_blocked(c.owner_id,$1) AND ((c.state<>'withdrawn' AND $3='no') OR ($3='yes' AND
        (EXISTS(SELECT 1 FROM crew_members m WHERE m.crew_id=c.id AND m.user_id=$1 AND m.active) OR EXISTS(SELECT 1 FROM crew_applications a JOIN crew_roles r ON r.id=a.role_id WHERE r.crew_id=c.id AND a.actor=$1))))
      AND (strpos(lower(c.title||' '||c.summary||' '||c.location||' '||array_to_string(c.skills,' ')),lower($2))>0 OR EXISTS(SELECT 1 FROM crew_roles r WHERE r.crew_id=c.id AND strpos(lower(r.title),lower($2))>0))
      ORDER BY c.created_at DESC,c.id LIMIT 100`,
          [actor, b.q, b.mine],
        )
      ).rows,
    };
  });
  app.post('/v1/social/crews', (req) =>
    write(db, req, async (tx, actor) => {
      const b = z
        .object({
          title,
          summary: z.string().trim().min(1).max(3000),
          skills: tags.default([]),
          location: z.string().trim().max(120).default(''),
          deadline: z.iso.datetime({ offset: true }).nullable().default(null),
          roles: z.array(roleFields).min(1).max(20),
        })
        .parse(req.body);
      if (b.deadline && Date.parse(b.deadline) <= Date.now()) throw conflict('截止日期已过');
      const c = (
        await tx.query(
          'INSERT INTO crew_projects(owner_id,title,summary,skills,location,deadline) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
          [actor, b.title, b.summary, b.skills, b.location, b.deadline],
        )
      ).rows[0]!;
      await tx.query('INSERT INTO crew_members(crew_id,user_id) VALUES($1,$2)', [c.id, actor]);
      for (const role of b.roles)
        await tx.query('INSERT INTO crew_roles(crew_id,title,terms,seats) VALUES($1,$2,$3,$4)', [
          c.id,
          role.title,
          role.terms,
          role.seats,
        ]);
      return c;
    }),
  );
  app.get('/v1/social/crews/:id', async (req) => {
    const actor = req.currentUser?.id ?? null,
      key = param(req),
      c = await getCrew(db, key, actor);
    const roles = (
      await db.query(
        `SELECT r.id,r.title,r.terms,r.seats,r.version,r.closed,(SELECT count(*)::int FROM crew_members m WHERE m.active AND m.role_id=r.id) AS filled
      FROM crew_roles r WHERE r.crew_id=$1 ORDER BY r.title,r.id`,
        [key],
      )
    ).rows;
    const applications = actor
      ? (
          await db.query(
            `SELECT a.id,a.actor,u.display_name,a.statement,a.state,a.role_id,a.terms_version,a.expires_at,
      CASE WHEN community_visible(p,$2) AND p.state='published' THEN p.id END work_id FROM crew_applications a JOIN crew_roles r ON r.id=a.role_id
      JOIN users u ON u.id=a.actor LEFT JOIN community_posts p ON p.id=a.work_id WHERE r.crew_id=$1 AND (a.actor=$2 OR $3=$2) AND NOT social_blocked(a.actor,$2) ORDER BY a.created_at DESC`,
            [key, actor, c.owner_id],
          )
        ).rows
      : [];
    const members = (
      await db.query(
        `SELECT m.user_id,u.display_name,m.role_id,CASE WHEN m.credit_approved OR m.user_id=$2 THEN m.credit ELSE '' END credit,m.credit_approved
      FROM crew_members m JOIN users u ON u.id=m.user_id WHERE m.crew_id=$1 AND m.active AND ($3 OR m.credit_approved) AND NOT social_blocked(m.user_id,$2) ORDER BY u.display_name`,
        [key, actor, Boolean(c.joined)],
      )
    ).rows;
    const outcomes = (
      await db.query(
        `SELECT p.id,p.title,d.approved,d.proposed_by FROM crew_deliverables d JOIN community_posts p ON p.id=d.post_id
      WHERE d.crew_id=$1 AND (d.approved OR $3) AND p.state='published' AND community_visible(p,$2)`,
        [key, actor, Boolean(c.joined)],
      )
    ).rows;
    return {
      id: key,
      title: c.title,
      summary: c.summary,
      skills: c.skills,
      state: c.state,
      owner: c.owner_id,
      version: c.version,
      joined: !!c.joined,
      roomId: c.joined ? c.room_id : null,
      pendingOwner: c.joined ? c.pending_owner : null,
      deadline: c.deadline,
      roles,
      applications,
      members,
      outcomes,
    };
  });
  app.put('/v1/social/crews/:id/manage', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        c = await getCrew(tx, key, actor, true);
      const b = z
        .discriminatedUnion('action', [
          z.object({
            action: z.literal('status'),
            state: z.enum(['open', 'closed', 'completed', 'withdrawn']),
            expectedVersion: version,
          }),
          z.object({
            action: z.literal('role'),
            role: id.optional(),
            ...roleFields.shape,
            closed: z.boolean(),
            expectedVersion: version,
          }),
          z.object({ action: z.literal('transfer'), target: id }),
          z.object({ action: z.literal('accept-owner') }),
          z.object({ action: z.literal('leave') }),
          z.object({ action: z.literal('remove'), target: id }),
          z.object({ action: z.literal('room') }),
          z.object({
            action: z.literal('credit'),
            name: z.string().trim().max(100),
            approved: z.boolean(),
          }),
          z.object({ action: z.literal('outcome'), post: id }),
          z.object({ action: z.literal('approve-outcome'), post: id, approved: z.boolean() }),
        ])
        .parse(req.body);
      if (!c.joined) throw denied();
      if (b.action === 'room') {
        let roomId = c.room_id;
        if (!roomId) {
          roomId = (
            await tx.query(
              "INSERT INTO social_rooms(kind,title,owner_id) VALUES('project',$1,$2) RETURNING id",
              [c.title, c.owner_id],
            )
          ).rows[0]!.id;
          await tx.query('UPDATE crew_projects SET room_id=$2 WHERE id=$1', [key, roomId]);
        }
        const room = (
          await tx.query('SELECT seq FROM social_rooms WHERE id=$1 FOR UPDATE', [roomId])
        ).rows[0]!;
        await tx.query(
          `INSERT INTO social_room_members(room_id,user_id,status,role,since_seq,cleared_seq,read_seq) VALUES($1,$2,'active',$3,$4,$4,$4)
          ON CONFLICT(room_id,user_id) DO UPDATE SET status='active',role=excluded.role,since_seq=$4,cleared_seq=$4,read_seq=$4,draft='',draft_version=social_room_members.draft_version+1
          WHERE social_room_members.status<>'active'`,
          [roomId, actor, c.owner_id === actor ? 'owner' : 'member', room.seq],
        );
        return { id: roomId };
      }
      if (b.action === 'credit') {
        await tx.query(
          'UPDATE crew_members SET credit=$3,credit_approved=$4 WHERE crew_id=$1 AND user_id=$2',
          [key, actor, b.name, b.approved && !!b.name],
        );
        return { ok: true };
      }
      if (b.action === 'outcome') {
        const p = await visiblePost(tx, b.post, actor, true);
        if (p.author !== actor || p.state !== 'published' || p.kind !== 'work') throw denied();
        await tx.query(
          'INSERT INTO crew_deliverables(crew_id,post_id,proposed_by,approved) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [key, b.post, actor, c.owner_id === actor],
        );
        return { ok: true };
      }
      if (b.action === 'accept-owner') {
        if (c.pending_owner !== actor) throw denied();
        await tx.query(
          'UPDATE crew_projects SET owner_id=$2,pending_owner=NULL,version=version+1 WHERE id=$1',
          [key, actor],
        );
        if (c.room_id) {
          await tx.query('UPDATE social_rooms SET owner_id=$2,version=version+1 WHERE id=$1', [
            c.room_id,
            actor,
          ]);
          await tx.query(
            "UPDATE social_room_members SET role=CASE WHEN user_id=$2 THEN 'owner' ELSE 'member' END WHERE room_id=$1 AND user_id IN ($2,$3)",
            [c.room_id, actor, c.owner_id],
          );
        }
        await tx.query('DELETE FROM crew_file_grants WHERE crew_id=$1', [key]);
        return { ok: true };
      }
      if (b.action === 'leave' || b.action === 'remove') {
        const target = b.action === 'remove' ? b.target : actor;
        if (target === c.owner_id || (target !== actor && c.owner_id !== actor)) throw denied();
        await tx.query(
          "UPDATE crew_applications SET state='left',updated_at=now() WHERE actor=$1 AND state='accepted' AND role_id IN (SELECT id FROM crew_roles WHERE crew_id=$2)",
          [target, key],
        );
        await tx.query(
          'UPDATE crew_members SET active=false,credit_approved=false WHERE crew_id=$1 AND user_id=$2',
          [key, target],
        );
        await tx.query('DELETE FROM crew_file_grants WHERE crew_id=$1 AND user_id=$2', [
          key,
          target,
        ]);
        await tx.query(
          'UPDATE crew_projects SET pending_owner=NULL WHERE id=$1 AND pending_owner=$2',
          [key, target],
        );
        if (c.room_id)
          await tx.query(
            "UPDATE social_room_members SET status='left' WHERE room_id=$1 AND user_id=$2",
            [c.room_id, target],
          );
        return { ok: true };
      }
      if (c.owner_id !== actor) throw denied();
      if (b.action === 'transfer') {
        if (
          actor === b.target ||
          !(
            await tx.query(
              'SELECT 1 FROM crew_members WHERE crew_id=$1 AND user_id=$2 AND active AND NOT social_blocked($2,$3)',
              [key, b.target, actor],
            )
          ).rowCount
        )
          throw invisible();
        await tx.query('UPDATE crew_projects SET pending_owner=$2 WHERE id=$1', [key, b.target]);
      }
      if (b.action === 'approve-outcome') {
        await visiblePost(tx, b.post, actor);
        await tx.query('UPDATE crew_deliverables SET approved=$3 WHERE crew_id=$1 AND post_id=$2', [
          key,
          b.post,
          b.approved,
        ]);
      }
      if (b.action === 'status') {
        if (c.version !== b.expectedVersion) throw conflict('项目已变更');
        await tx.query('UPDATE crew_projects SET state=$2,version=version+1 WHERE id=$1', [
          key,
          b.state,
        ]);
        if (b.state !== 'open')
          await tx.query(
            "UPDATE crew_applications SET state='expired',updated_at=now() WHERE state='offered' AND role_id IN (SELECT id FROM crew_roles WHERE crew_id=$1)",
            [key],
          );
      }
      if (b.action === 'role') {
        if (b.role) {
          const count = Number(
            (
              await tx.query(
                'SELECT count(*) n FROM crew_members WHERE crew_id=$1 AND role_id=$2 AND active',
                [key, b.role],
              )
            ).rows[0]!.n,
          );
          if (count > b.seats) throw conflict('名额少于当前队员人数');
          if (
            !(
              await tx.query(
                'UPDATE crew_roles SET title=$3,terms=$4,seats=$5,closed=$6,version=version+1 WHERE id=$1 AND crew_id=$2 AND version=$7',
                [b.role, key, b.title, b.terms, b.seats, b.closed, b.expectedVersion],
              )
            ).rowCount
          )
            throw conflict('岗位已变更');
          await tx.query(
            "UPDATE crew_applications SET state='expired',updated_at=now() WHERE role_id=$1 AND state IN ('applied','offered')",
            [b.role],
          );
        } else {
          if (c.version !== b.expectedVersion) throw conflict('项目已变更');
          await tx.query(
            'INSERT INTO crew_roles(crew_id,title,terms,seats,closed) VALUES($1,$2,$3,$4,$5)',
            [key, b.title, b.terms, b.seats, b.closed],
          );
        }
        await tx.query('UPDATE crew_projects SET version=version+1 WHERE id=$1', [key]);
      }
      return { ok: true };
    }),
  );
  app.post('/v1/social/crews/:id/applications', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        c = await getCrew(tx, key, actor, true),
        b = z
          .object({
            role: id,
            expectedVersion: version,
            statement: z.string().trim().min(1).max(1500),
            work: id.optional(),
          })
          .parse(req.body);
      if (
        c.joined ||
        c.state !== 'open' ||
        (c.deadline && new Date(c.deadline).getTime() <= Date.now())
      )
        throw denied();
      const r = (
        await tx.query('SELECT * FROM crew_roles WHERE id=$1 AND crew_id=$2 AND NOT closed', [
          b.role,
          key,
        ])
      ).rows[0];
      if (!r || r.version !== b.expectedVersion) throw conflict('招募岗位已更新');
      if (
        (
          await tx.query(
            'SELECT count(*)::int filled FROM crew_members WHERE role_id=$1 AND active',
            [b.role],
          )
        ).rows[0]!.filled >= r.seats
      )
        throw conflict('该岗位名额已满');
      if (b.work) {
        const p = await visiblePost(tx, b.work, actor);
        if (
          p.author !== actor ||
          p.kind !== 'work' ||
          p.state !== 'published' ||
          !(
            await tx.query(
              'SELECT 1 FROM community_posts p WHERE p.id=$1 AND community_visible(p,$2)',
              [b.work, c.owner_id],
            )
          ).rowCount
        )
          throw denied();
      }
      const result = (
        await tx.query(
          `INSERT INTO crew_applications(role_id,actor,statement,work_id,terms_version) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(role_id,actor) WHERE state IN ('applied','offered','accepted') DO UPDATE SET statement=excluded.statement,work_id=excluded.work_id,updated_at=now()
      WHERE crew_applications.state='applied' RETURNING id,state`,
          [b.role, actor, b.statement, b.work ?? null, b.expectedVersion],
        )
      ).rows[0];
      if (!result) throw conflict('已进入确认流程');
      return result;
    }),
  );
  app.post('/v1/social/crews/:id/applications/:application', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        c = await getCrew(tx, key, actor, true),
        action = z
          .object({ action: z.enum(['offer', 'accept', 'decline', 'withdraw']) })
          .parse(req.body).action;
      const a = (
        await tx.query(
          `SELECT a.*,r.closed,r.seats,r.version AS role_version FROM crew_applications a JOIN crew_roles r ON r.id=a.role_id
      WHERE a.id=$1 AND r.crew_id=$2 AND ($3=$4::uuid OR a.actor=$3) AND NOT social_blocked(a.actor,$4) FOR UPDATE OF r,a`,
          [param(req, 'application'), key, actor, c.owner_id],
        )
      ).rows[0];
      if (!a) throw invisible();
      if (
        (action === 'offer' && actor !== c.owner_id) ||
        (action === 'accept' && actor !== a.actor) ||
        (action === 'withdraw' && actor !== a.actor)
      )
        throw denied();
      if (
        (action === 'accept' && a.state === 'accepted') ||
        (action === 'offer' && a.state === 'offered')
      )
        return { state: a.state };
      if (action === 'withdraw' || action === 'decline') {
        if (!['offered', 'applied'].includes(a.state)) throw conflict('申请已处理');
        const state = action === 'withdraw' ? 'withdrawn' : 'declined';
        await tx.query('UPDATE crew_applications SET state=$2,updated_at=now() WHERE id=$1', [
          a.id,
          state,
        ]);
        return { state };
      }
      if (
        c.state !== 'open' ||
        a.closed ||
        a.role_version !== a.terms_version ||
        (c.deadline && new Date(c.deadline).getTime() <= Date.now())
      )
        throw conflict('招募条件已改变');
      if (action === 'offer') {
        if (a.state !== 'applied') throw conflict('报名已改变');
        await tx.query(
          "UPDATE crew_applications SET state='offered',expires_at=now()+interval '7 days',updated_at=now() WHERE id=$1",
          [a.id],
        );
        return { state: 'offered' };
      }
      if (a.state !== 'offered' || new Date(a.expires_at).getTime() <= Date.now() || c.joined)
        throw conflict('邀请已失效');
      const count = (
        await tx.query('SELECT count(*)::int n FROM crew_members WHERE role_id=$1 AND active', [
          a.role_id,
        ])
      ).rows[0]!.n;
      if (count >= a.seats) throw conflict('该岗位名额已满');
      await tx.query("UPDATE crew_applications SET state='accepted',updated_at=now() WHERE id=$1", [
        a.id,
      ]);
      await tx.query(
        `INSERT INTO crew_members(crew_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT(crew_id,user_id) DO UPDATE SET active=true,role_id=excluded.role_id,credit='',credit_approved=false`,
        [key, actor, a.role_id],
      );
      return { state: 'accepted' };
    }),
  );
}
