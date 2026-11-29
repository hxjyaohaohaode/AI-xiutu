import { transaction, type Database, type Queryable } from '@ai-xiutu/db';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HttpError, id, lockUserSession, requireUser } from '../core.js';

export const ids = z
  .array(id)
  .max(100)
  .transform((values) => [...new Set(values)]);
export const tags = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .transform((values) => [...new Set(values)]);
export const version = z.number().int().positive();
export const invisible = () => new HttpError(404, 'SOCIAL_NOT_FOUND', '内容不存在或无权访问');
export const denied = () => new HttpError(403, 'SOCIAL_FORBIDDEN', '当前关系或角色没有此权限');
export const conflict = (message: string) => new HttpError(409, 'SOCIAL_CONFLICT', message);
export const param = (req: FastifyRequest, key = 'id') =>
  id.parse((req.params as Record<string, string>)[key]);
export function write<T>(
  db: Database,
  req: FastifyRequest,
  work: (tx: Queryable, actor: string) => Promise<T>,
) {
  const actor = requireUser(req).id;
  return transaction(db, async (tx) => {
    await lockUserSession(tx, actor, req.cookies.xiutu_session ?? '');
    return work(tx, actor);
  });
}
export async function pairLock(tx: Queryable, a: string, b: string) {
  if (a === b) throw denied();
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    'contact:' + [a, b].sort().join(':'),
  ]);
}
export async function reachable(db: Queryable, actor: string, target: string) {
  if (
    !(
      await db.query(
        "SELECT 1 FROM users WHERE id=$2 AND status='active' AND NOT social_blocked($1,$2)",
        [actor, target],
      )
    ).rowCount
  )
    throw invisible();
}
export async function roomAccess(db: Queryable, room: string, actor: string, lock = false) {
  const { rows } = await db.query(
    `SELECT r.*,m.role,m.since_seq,m.cleared_seq,m.read_seq,m.draft,m.draft_version,m.pinned,m.archived,m.muted
    FROM social_rooms r JOIN social_room_members m ON m.room_id=r.id AND m.user_id=$2 AND m.status='active'
    WHERE r.id=$1 AND social_room_allowed(r.id,$2) AND r.closed_at IS NULL AND (r.kind<>'dm' OR NOT social_blocked(r.dm_lo,r.dm_hi)) ${lock ? 'FOR UPDATE OF r,m' : ''}`,
    [room, actor],
  );
  if (!rows[0]) throw invisible();
  return rows[0];
}
export async function inviteMember(tx: Queryable, room: string, actor: string, target: string) {
  await reachable(tx, actor, target);
  if (
    actor === target ||
    !(
      await tx.query(
        `SELECT 1 WHERE social_friends($1,$2) OR EXISTS(
    SELECT 1 FROM memberships a JOIN memberships b USING(space_id) WHERE a.user_id=$1 AND b.user_id=$2)`,
        [actor, target],
      )
    ).rowCount
  )
    throw denied();
  await tx.query(
    `INSERT INTO social_room_members(room_id,user_id,status,invited_by) VALUES($1,$2,'invited',$3)
    ON CONFLICT(room_id,user_id) DO UPDATE SET status='invited',role='member',invited_by=$3
    WHERE social_room_members.status IN ('left','removed','declined')`,
    [room, target, actor],
  );
}
export async function visiblePost(db: Queryable, post: string, actor: string | null, lock = false) {
  const { rows } = await db.query(
    `SELECT p.* FROM community_posts p WHERE p.id=$1 AND community_visible(p,$2) ${lock ? 'FOR UPDATE' : ''}`,
    [post, actor],
  );
  if (!rows[0]) throw invisible();
  return rows[0];
}
