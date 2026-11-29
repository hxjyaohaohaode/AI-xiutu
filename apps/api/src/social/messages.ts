import type { Database, Queryable } from '@ai-xiutu/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hash, HttpError, id, projectAccess, requireUser } from '../core.js';
import { conflict, denied, ids, invisible, param, roomAccess, version, write } from './access.js';
import { canDirect } from './rooms.js';
import { canWriteDiscussion } from './transfers.js';

const refSchema = z.object({
  kind: z.enum(['document', 'artwork']),
  id,
  version,
  anchor: z.string().trim().max(160).optional(),
});
type Reference = z.infer<typeof refSchema>;
export async function referenceView(db: Queryable, actor: string, ref: Reference) {
  const q =
    ref.kind === 'document'
      ? `SELECT d.project_id,v.title FROM documents d JOIN document_versions v ON v.document_id=d.id AND v.version=$2 WHERE d.id=$1`
      : `SELECT a.project_id,a.title FROM artworks a JOIN revisions v ON v.artwork_id=a.id AND v.version=$2
      JOIN revision_sources rs ON rs.revision_id=v.id JOIN assets s ON s.id=rs.asset_id AND s.deleted_at IS NULL WHERE a.id=$1 AND a.deleted_at IS NULL`;
  const row = (await db.query(q, [ref.id, ref.version])).rows[0];
  if (!row) return { available: false as const };
  try {
    await projectAccess(db, row.project_id, actor, 'read');
  } catch (e) {
    if (e instanceof HttpError && (e.statusCode === 403 || e.statusCode === 404))
      return { available: false as const };
    throw e;
  }
  return { available: true as const, ...ref, title: row.title, projectId: row.project_id };
}
export async function visibleMessage(db: Queryable, room: string, key: string, actor: string) {
  const { rows } = await db.query(
    `SELECT x.* FROM social_messages x JOIN social_room_members m ON m.room_id=x.room_id AND m.user_id=$3 AND m.status='active'
    JOIN social_rooms r ON r.id=x.room_id AND r.closed_at IS NULL WHERE x.id=$2 AND x.room_id=$1 AND social_room_allowed(r.id,$3) AND x.seq>greatest(m.since_seq,m.cleared_seq)
    AND x.withdrawn_at IS NULL AND NOT social_blocked($3,x.sender) AND (r.kind<>'dm' OR NOT social_blocked(r.dm_lo,r.dm_hi))`,
    [room, key, actor],
  );
  if (!rows[0]) throw invisible();
  return rows[0];
}
export function registerMessages(app: FastifyInstance, db: Database) {
  app.get('/v1/social/rooms/:id/messages', async (req) => {
    const actor = requireUser(req).id,
      room = param(req),
      r = await roomAccess(db, room, actor);
    const q = z
      .object({
        before: z.coerce.number().int().positive().optional(),
        after: z.coerce.number().int().nonnegative().optional(),
        q: z.string().trim().max(140).optional(),
        day: z.iso.date().optional(),
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
          .optional(),
        timeZone: z
          .string()
          .min(1)
          .max(96)
          .refine((v) => {
            try {
              new Intl.DateTimeFormat('en', { timeZone: v });
              return /^[A-Za-z][A-Za-z0-9_+/.-]*$/.test(v);
            } catch {
              return false;
            }
          })
          .default('UTC'),
        sender: id.optional(),
        media: z.enum(['image', 'audio', 'file', 'reference']).optional(),
        around: id.optional(),
        thread: id.optional(),
        limit: z.coerce.number().int().min(1).max(100).default(60),
      })
      .refine((q) => !(q.day && q.month), 'Choose one calendar interval')
      .refine(
        (q) =>
          !q.around ||
          [q.before, q.after, q.q, q.day, q.month, q.thread, q.sender, q.media].every(
            (v) => v === undefined,
          ),
        'A message context cannot be filtered',
      )
      .parse(req.query);
    const anchor = q.around ? await visibleMessage(db, room, q.around, actor) : null;
    const { rows } = await db.query(
      `SELECT x.id,x.seq,x.sender,u.display_name,x.body,x.reply_to,x.mentions,x.everyone,x.reference,x.version,x.created_at,x.edited_at,x.withdrawn_at,
      a.id attachment_id,a.name attachment_name,a.mime, social_blocked($2,x.sender) blocked,
      EXISTS(SELECT 1 FROM social_messages p WHERE p.id=x.reply_to AND p.seq>greatest(m.since_seq,m.cleared_seq) AND p.withdrawn_at IS NULL AND NOT social_blocked($2,p.sender)) reply_visible
      FROM social_messages x JOIN users u ON u.id=x.sender JOIN social_room_members m ON m.room_id=x.room_id AND m.user_id=$2 AND m.status='active'
      JOIN social_rooms live ON live.id=m.room_id AND social_room_allowed(live.id,$2) AND live.closed_at IS NULL AND (live.kind<>'dm' OR NOT social_blocked(live.dm_lo,live.dm_hi))
      LEFT JOIN social_uploads a ON a.id=x.attachment WHERE x.room_id=$1 AND x.seq>greatest(m.since_seq,m.cleared_seq,$3::int)
      AND ($4::int IS NULL OR x.seq<$4) AND ($5::text IS NULL OR (x.withdrawn_at IS NULL AND NOT social_blocked($2,x.sender) AND
        (strpos(lower(x.body),lower($5))>0 OR strpos(lower(a.name),lower($5))>0))) AND ($6::date IS NULL OR
        (x.created_at >= ($6::date::timestamp AT TIME ZONE $13::text) AND x.created_at < (($6::date + CASE WHEN $14 THEN interval '1 month' ELSE interval '1 day' END) AT TIME ZONE $13::text)))
      AND ($7::uuid IS NULL OR ((x.reply_to=$7 OR x.id=$7) AND EXISTS(SELECT 1 FROM social_messages t WHERE t.id=$7 AND t.room_id=x.room_id AND t.seq>greatest(m.since_seq,m.cleared_seq) AND NOT social_blocked($2,t.sender) AND t.withdrawn_at IS NULL)))
      AND (($10::uuid IS NULL AND $11::text IS NULL) OR (x.withdrawn_at IS NULL AND NOT social_blocked($2,x.sender)
        AND ($10::uuid IS NULL OR x.sender=$10)
        AND ($11::text IS NULL OR ($11='image' AND a.mime LIKE 'image/%') OR ($11='audio' AND a.mime LIKE 'audio/%')
          OR ($11='file' AND a.id IS NOT NULL AND a.mime NOT LIKE 'image/%' AND a.mime NOT LIKE 'audio/%') OR ($11='reference' AND x.reference IS NOT NULL))))
      AND ($12::int IS NULL OR (x.seq >= $12::bigint - (($8::int-1)/2) AND EXISTS(SELECT 1 FROM social_messages target WHERE target.room_id=x.room_id AND target.seq=$12 AND target.seq>greatest(m.since_seq,m.cleared_seq) AND target.withdrawn_at IS NULL AND NOT social_blocked($2,target.sender))))
      ORDER BY CASE WHEN $9 THEN x.seq END ASC,x.seq DESC LIMIT $8`,
      [
        room,
        actor,
        q.after ?? 0,
        q.before ?? null,
        q.q || null,
        q.day ?? (q.month ? q.month + '-01' : null),
        q.thread ?? null,
        q.limit,
        q.after !== undefined || !!anchor,
        q.sender ?? null,
        q.media ?? null,
        anchor?.seq ?? null,
        q.timeZone,
        !!q.month,
      ],
    );
    const ordered = q.after !== undefined || anchor ? rows : rows.reverse();
    return {
      items: await Promise.all(
        ordered.map(async (x) =>
          x.withdrawn_at || x.blocked
            ? { id: x.id, seq: x.seq, hidden: x.blocked ? 'blocked' : 'withdrawn' }
            : {
                id: x.id,
                seq: x.seq,
                sender: x.sender,
                name: x.display_name,
                body: x.body,
                version: x.version,
                createdAt: x.created_at,
                edited: !!x.edited_at,
                replied: !!x.reply_to,
                replyTo: x.reply_visible ? x.reply_to : null,
                mentioned: x.mentions.includes(actor) || x.everyone,
                attachment: x.attachment_id
                  ? { id: x.attachment_id, name: x.attachment_name, mime: x.mime }
                  : null,
                reference: x.reference ? await referenceView(db, actor, x.reference) : null,
              },
        ),
      ),
      readSeq: r.read_seq,
    };
  });
  app.post('/v1/social/rooms/:id/messages', (req) =>
    write(db, req, async (tx, actor) => {
      const room = param(req),
        b = z
          .object({
            key: id,
            body: z.string().trim().max(12000).default(''),
            replyTo: id.optional(),
            mentions: ids.default([]),
            everyone: z.boolean().default(false),
            attachment: id.optional(),
            reference: refSchema.optional(),
          })
          .parse(req.body);
      if (!b.body && !b.attachment && !b.reference)
        throw new HttpError(400, 'EMPTY_MESSAGE', '请输入消息或选择附件');
      const r = await roomAccess(tx, room, actor, true);
      await canWriteDiscussion(tx, room, actor);
      if (r.kind === 'dm') await canDirect(tx, actor, r.dm_lo === actor ? r.dm_hi : r.dm_lo);
      const signature = hash(JSON.stringify(b)),
        prior = (
          await tx.query(
            'SELECT id,seq,request_hash FROM social_messages WHERE room_id=$1 AND sender=$2 AND client_key=$3',
            [room, actor, b.key],
          )
        ).rows[0];
      if (prior) {
        if (prior.request_hash !== signature) throw conflict('发送编号对应另一条消息');
        return { id: prior.id, seq: prior.seq };
      }
      if (b.everyone && r.role === 'member') throw denied();
      if (b.replyTo) await visibleMessage(tx, room, b.replyTo, actor);
      if (
        b.mentions.length !==
        (
          await tx.query(
            "SELECT user_id FROM social_room_members WHERE room_id=$1 AND user_id=ANY($2) AND status='active' AND NOT social_blocked($3,user_id)",
            [room, b.mentions, actor],
          )
        ).rowCount
      )
        throw denied();
      if (
        b.attachment &&
        !(
          await tx.query('SELECT id FROM social_uploads WHERE id=$1 AND actor=$2 AND ready', [
            b.attachment,
            actor,
          ])
        ).rowCount
      )
        throw invisible();
      if (b.reference && !(await referenceView(tx, actor, b.reference)).available)
        throw invisible();
      const seq = (
        await tx.query('UPDATE social_rooms SET seq=seq+1 WHERE id=$1 RETURNING seq', [room])
      ).rows[0]!.seq;
      const { rows } = await tx.query(
        `INSERT INTO social_messages(room_id,seq,sender,client_key,request_hash,body,reply_to,mentions,everyone,attachment,reference)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id,seq`,
        [
          room,
          seq,
          actor,
          b.key,
          signature,
          b.body,
          b.replyTo ?? null,
          b.mentions,
          b.everyone,
          b.attachment ?? null,
          b.reference ?? null,
        ],
      );
      return rows[0];
    }),
  );
  app.patch('/v1/social/rooms/:id/messages/:message', (req) =>
    write(db, req, async (tx, actor) => {
      const room = param(req),
        key = param(req, 'message'),
        b = z
          .discriminatedUnion('action', [
            z.object({
              action: z.literal('edit'),
              body: z.string().trim().min(1).max(12000),
              expectedVersion: version,
            }),
            z.object({ action: z.literal('withdraw'), expectedVersion: version }),
          ])
          .parse(req.body);
      const r = await roomAccess(tx, room, actor, true),
        message = await visibleMessage(tx, room, key, actor);
      if (message.sender !== actor) throw denied();
      if (b.action === 'edit') await canWriteDiscussion(tx, room, actor);
      if (b.action === 'edit' && r.kind === 'dm')
        await canDirect(tx, actor, r.dm_lo === actor ? r.dm_hi : r.dm_lo);
      if (message.version !== b.expectedVersion) throw conflict('消息已修订，请重新载入');
      const { rows } =
        b.action === 'edit'
          ? await tx.query(
              'UPDATE social_messages SET body=$2,edited_at=now(),version=version+1 WHERE id=$1 RETURNING version',
              [key, b.body],
            )
          : await tx.query(
              "UPDATE social_messages SET body='',reference=NULL,attachment=NULL,mentions='{}',withdrawn_at=now(),version=version+1 WHERE id=$1 RETURNING version",
              [key],
            );
      return rows[0];
    }),
  );
}
