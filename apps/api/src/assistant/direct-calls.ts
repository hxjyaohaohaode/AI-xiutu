import type { FastifyInstance, FastifyRequest } from 'fastify';
import { transaction, type Database, type Queryable } from '@ai-xiutu/db';
import { TEAM_VOICE_MAX_MEMBERS } from '@ai-xiutu/contracts';
import { z } from 'zod';
import {
  id,
  HttpError,
  lockUserSession,
  projectAccess,
  rateLimit,
  requireUser,
  spaceRole,
} from '../core.js';

const invitees = z
  .array(id)
  .min(1)
  .max(TEAM_VOICE_MAX_MEMBERS - 1);
const unavailable = () => new HttpError(404, 'CALL_NOT_FOUND', '通话不存在或已不可访问');
const live =
  "c.ended_at IS NULL AND c.expires_at>clock_timestamp() AND EXISTS(SELECT 1 FROM team_call_members host JOIN users h ON h.id=host.user_id AND h.status='active' WHERE host.call_id=c.id AND host.user_id=c.created_by AND host.state='accepted')";
const callFields = `SELECT c.id,c.space_id AS "spaceId",s.name AS "spaceName",c.created_by AS "hostId",
  p.id AS "linkedProjectId",p.title AS "linkedProjectTitle",owner.display_name AS "hostName",c.created_at AS "createdAt",c.expires_at AS "expiresAt",
  CASE WHEN c.ended_at IS NOT NULL THEN 'ended' WHEN c.expires_at<=clock_timestamp() THEN 'expired'
    WHEN NOT (${live}) THEN 'ended' ELSE 'open' END AS status,viewer.state AS "myState",
  (SELECT jsonb_agg(jsonb_build_object('userId',m.user_id,'displayName',u.display_name,'state',m.state)
      ORDER BY (m.user_id=c.created_by) DESC,u.display_name,m.user_id)
     FROM team_call_members m JOIN users u ON u.id=m.user_id AND u.status='active' WHERE m.call_id=c.id) AS members
  FROM team_calls c JOIN spaces s ON s.id=c.space_id JOIN users owner ON owner.id=c.created_by
  LEFT JOIN projects p ON p.id=c.linked_project_id AND p.space_id=c.space_id AND p.deleted_at IS NULL AND NOT p.call_home
  JOIN team_call_members viewer ON viewer.call_id=c.id AND viewer.user_id=$1`;

export async function lockAcceptedDirectCall(
  tx: Queryable,
  callId: string,
  actorId: string,
  projectId: string,
) {
  const { rowCount } = await tx.query(
    `SELECT c.id FROM team_calls c JOIN team_call_members m ON m.call_id=c.id
    WHERE c.id=$1 AND m.user_id=$2 AND c.project_id=$3 AND m.state='accepted' AND ${live} FOR SHARE OF c,m`,
    [callId, actorId, projectId],
  );
  if (!rowCount) throw unavailable();
}

export function registerDirectCalls(app: FastifyInstance, db: Database) {
  app.addHook('preHandler', async (req) => {
    if (!/^\/v1\/projects\/:projectId\/(assistant|voice)/.test(req.routeOptions.url ?? '')) return;
    const actor = requireUser(req);
    await projectAccess(db, id.parse((req.params as { projectId: string }).projectId), actor.id);
  });
  async function lockRoom(
    tx: Queryable,
    req: FastifyRequest,
    hostOnly: boolean,
    allowClosed = false,
  ) {
    const actor = requireUser(req),
      callId = id.parse((req.params as { id: string }).id);
    await lockUserSession(tx, actor.id, req.cookies.xiutu_session ?? '');
    const hint = (
      await tx.query('SELECT space_id FROM team_call_members WHERE call_id=$1 AND user_id=$2', [
        callId,
        actor.id,
      ])
    ).rows[0];
    if (!hint) throw unavailable();
    await tx.query('SELECT id FROM spaces WHERE id=$1 FOR SHARE', [hint.space_id]);
    const room = (
      await tx.query(
        `SELECT c.id,c.space_id,c.created_by,m.state,(${live}) AS live
      FROM team_calls c JOIN team_call_members m ON m.call_id=c.id AND m.user_id=$2
      WHERE c.id=$1 FOR UPDATE OF c,m`,
        [callId, actor.id],
      )
    ).rows[0];
    if (!room || (!room.live && !allowClosed)) throw unavailable();
    if (hostOnly && room.created_by !== actor.id)
      throw new HttpError(403, 'CALL_HOST_REQUIRED', '仅发起人可管理这次通话');
    return room;
  }
  async function addMembers(tx: Queryable, callId: string, spaceId: string, users: string[]) {
    const active = await tx.query(
      "SELECT m.user_id FROM memberships m JOIN users u ON u.id=m.user_id AND u.status='active' WHERE space_id=$1 AND user_id=ANY($2::uuid[]) ORDER BY m.user_id FOR SHARE OF m,u",
      [spaceId, users],
    );
    if (active.rowCount !== users.length)
      throw new HttpError(400, 'CALL_MEMBER_UNAVAILABLE', '只能邀请当前团队中的成员');
    await tx.query(
      `INSERT INTO team_call_members(call_id,space_id,user_id,state)
      SELECT $1,$2,target,'pending' FROM unnest($3::uuid[]) target ON CONFLICT(call_id,user_id) DO NOTHING`,
      [callId, spaceId, users],
    );
  }
  app.get('/v1/me/team-calls', async (req, reply) => {
    const actor = requireUser(req),
      { history } = z
        .object({ history: z.enum(['true', 'false']).optional() })
        .strict()
        .parse(req.query);
    reply.header('Cache-Control', 'private, no-store');
    const { rows } = await db.query(
      `${callFields} WHERE ${history === 'true' ? "c.created_at>clock_timestamp()-interval '30 days'" : live + " AND viewer.state<>'declined'"} ORDER BY c.created_at DESC LIMIT 60`,
      [actor.id],
    );
    return { calls: rows };
  });
  app.post('/v1/spaces/:id/calls', async (req, reply) => {
    const actor = requireUser(req),
      spaceId = id.parse((req.params as { id: string }).id);
    const body = z
      .object({ memberIds: invitees, idempotencyKey: id, linkedProjectId: id.optional() })
      .strict()
      .parse(req.body);
    const members = [...new Set(body.memberIds)].sort();
    if (members.includes(actor.id))
      throw new HttpError(400, 'CALL_SELF_INVITE', '请选择其他团队成员');
    await rateLimit(db, 'direct-call:' + actor.id, 24, 3600);
    const result = await transaction(db, async (tx) => {
      await lockUserSession(tx, actor.id, req.cookies.xiutu_session ?? '');
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'call-create:' + actor.id + ':' + body.idempotencyKey,
      ]);
      const team = await tx.query("SELECT id FROM spaces WHERE id=$1 AND kind='team' FOR UPDATE", [
        spaceId,
      ]);
      if (!team.rowCount) throw unavailable();
      await spaceRole(tx, spaceId, actor.id);
      const prior = (
        await tx.query(
          'SELECT id,space_id,initial_members,linked_project_id FROM team_calls WHERE created_by=$1 AND request_key=$2',
          [actor.id, body.idempotencyKey],
        )
      ).rows[0];
      if (prior) {
        if (
          prior.space_id !== spaceId ||
          prior.initial_members.join(',') !== members.join(',') ||
          prior.linked_project_id !== (body.linkedProjectId ?? null)
        )
          throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', '这次邀请的成员已改变');
        return { id: prior.id, created: false };
      }
      if (body.linkedProjectId) {
        const target = await tx.query(
          'SELECT id FROM projects WHERE id=$1 AND space_id=$2 AND deleted_at IS NULL AND NOT call_home FOR SHARE',
          [body.linkedProjectId, spaceId],
        );
        if (!target.rowCount)
          throw new HttpError(404, 'PROJECT_NOT_FOUND', '只能关联当前团队中可访问的项目');
      }
      // The private audio has no document. This empty team ledger anchors existing quota holds.
      const ledger = (
        await tx.query(
          `INSERT INTO projects(space_id,title,created_by,call_home)
        VALUES($1,'团队通话',$2,true) ON CONFLICT(space_id) WHERE call_home DO UPDATE SET call_home=true RETURNING id`,
          [spaceId, actor.id],
        )
      ).rows[0]!;
      const call = (
        await tx.query(
          'INSERT INTO team_calls(space_id,project_id,created_by,request_key,initial_members,linked_project_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
          [
            spaceId,
            ledger.id,
            actor.id,
            body.idempotencyKey,
            members,
            body.linkedProjectId ?? null,
          ],
        )
      ).rows[0]!;
      await tx.query(
        "INSERT INTO team_call_members(call_id,space_id,user_id,state) VALUES($1,$2,$3,'accepted')",
        [call.id, spaceId, actor.id],
      );
      await addMembers(tx, call.id, spaceId, members);
      return { id: call.id, created: true };
    });
    return reply.code(result.created ? 201 : 200).send({ id: result.id });
  });
  app.post('/v1/team-calls/:id/respond', async (req) => {
    const actor = requireUser(req),
      { state } = z
        .object({ state: z.enum(['accepted', 'declined']) })
        .strict()
        .parse(req.body);
    await transaction(db, async (tx) => {
      const room = await lockRoom(tx, req, false);
      if (room.created_by === actor.id && state === 'declined')
        throw new HttpError(409, 'CALL_HOST_REQUIRED', '发起人可结束本次通话');
      if (room.state === 'declined' && state === 'accepted')
        throw new HttpError(409, 'CALL_INVITE_DECLINED', '这条邀请已谢绝');
      await tx.query('UPDATE team_call_members SET state=$3 WHERE call_id=$1 AND user_id=$2', [
        room.id,
        actor.id,
        state,
      ]);
    });
    return { ok: true };
  });
  app.post('/v1/team-calls/:id/members', async (req) => {
    const { memberIds } = z.object({ memberIds: invitees }).strict().parse(req.body);
    await transaction(db, async (tx) => {
      const room = await lockRoom(tx, req, true);
      const existing = (
        await tx.query('SELECT user_id,state FROM team_call_members WHERE call_id=$1', [room.id])
      ).rows;
      const fresh = [...new Set(memberIds)].filter(
        (user) => !existing.some((m) => m.user_id === user),
      );
      if (
        existing.filter((m) => m.state !== 'declined').length + fresh.length >
        TEAM_VOICE_MAX_MEMBERS
      )
        throw new HttpError(409, 'CALL_FULL', '这次通话的成员名额已满');
      if (fresh.length) await addMembers(tx, room.id, room.space_id, fresh);
    });
    return { ok: true };
  });
  app.delete('/v1/team-calls/:id/members/:userId', async (req) => {
    const target = id.parse((req.params as { userId: string }).userId);
    await transaction(db, async (tx) => {
      const room = await lockRoom(tx, req, true);
      if (target === room.created_by)
        throw new HttpError(409, 'CALL_HOST_REQUIRED', '发起人可结束本次通话');
      await tx.query('DELETE FROM team_call_members WHERE call_id=$1 AND user_id=$2', [
        room.id,
        target,
      ]);
    });
    return { ok: true };
  });
  app.delete('/v1/team-calls/:id', async (req) => {
    await transaction(db, async (tx) => {
      const room = await lockRoom(tx, req, true, true);
      if (room.live)
        await tx.query('UPDATE team_calls SET ended_at=clock_timestamp() WHERE id=$1', [room.id]);
    });
    return { ok: true };
  });
}
