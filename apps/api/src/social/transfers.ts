import { emit, type Database, type Queryable } from '@ai-xiutu/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hash, id, lockProjectMutation, projectAccess, requireUser, title } from '../core.js';
import { conflict, denied, invisible, param, roomAccess, write } from './access.js';

export async function canWriteDiscussion(tx: Queryable, room: string, actor: string) {
  const d = (await tx.query('SELECT project_id FROM project_discussions WHERE room_id=$1', [room]))
    .rows[0];
  if (d) await projectAccess(tx, d.project_id, actor, 'comment');
}
async function snapshot(
  tx: Queryable,
  room: string,
  project: string,
  actor: string,
  keys: string[],
  kind: string,
  caption: string,
) {
  const r = await roomAccess(tx, room, actor, true),
    p = await lockProjectMutation(tx, project, actor);
  const messages = (
    await tx.query(
      `SELECT x.id,x.seq,x.version,x.body,x.sender,u.display_name FROM social_messages x JOIN users u ON u.id=x.sender AND u.status='active'
   WHERE x.room_id=$1 AND x.id=ANY($2) AND x.seq>greatest($3::int,$4::int) AND x.withdrawn_at IS NULL AND NOT social_blocked($5,x.sender) AND x.body<>'' ORDER BY x.seq`,
      [room, keys, r.cleared_seq, r.since_seq, actor],
    )
  ).rows;
  if (!keys.length || messages.length !== keys.length) throw invisible();
  const recipients = (
    await tx.query(
      `SELECT DISTINCT u.id,u.display_name FROM users u WHERE u.status='active' AND
 (EXISTS(SELECT 1 FROM memberships m WHERE m.space_id=$1 AND m.user_id=u.id)
  OR EXISTS(SELECT 1 FROM share_grants g JOIN spaces s ON s.id=$1 WHERE g.project_id=$2 AND g.target_user_id=u.id
     AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND ((g.mode='reference' AND (s.sharing_policy->>'allowReference')::boolean) OR
       (g.mode='copy' AND (s.sharing_policy->>'allowCopy')::boolean)))) ORDER BY u.id`,
      [p.space_id, project],
    )
  ).rows;
  const body = messages.map((m) => m.display_name + ' · ' + m.body).join('\n\n');
  if (body.length > (kind === 'task' ? 2000 : 100000)) throw conflict('所选内容超过目标文件长度');
  const signature = hash(
    JSON.stringify([
      project,
      p.title,
      kind,
      caption,
      messages.map((m) => [m.id, m.version, m.sender, hash(m.body), m.display_name]),
      recipients,
    ]),
  );
  return { signature, recipients, messages, body, space: p.space_id, projectTitle: p.title };
}
export function registerTransfers(app: FastifyInstance, db: Database) {
  app.put('/v1/projects/:id/discussion', (req) =>
    write(db, req, async (tx, actor) => {
      const project = param(req),
        p = await projectAccess(tx, project, actor, 'read');
      if (
        !(
          await tx.query('SELECT 1 FROM memberships WHERE space_id=$1 AND user_id=$2 FOR SHARE', [
            p.space_id,
            actor,
          ])
        ).rowCount
      )
        throw denied();
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'project-discussion:' + project,
      ]);
      let discussion = (
        await tx.query('SELECT room_id FROM project_discussions WHERE project_id=$1', [project])
      ).rows[0];
      if (!discussion) {
        const room = (
          await tx.query(
            "INSERT INTO social_rooms(kind,title,owner_id) VALUES('project',$1,$2) RETURNING id",
            [p.title, actor],
          )
        ).rows[0]!;
        discussion = (
          await tx.query('INSERT INTO project_discussions VALUES($1,$2) RETURNING room_id', [
            project,
            room.id,
          ])
        ).rows[0]!;
      }
      const r = (
        await tx.query('SELECT seq FROM social_rooms WHERE id=$1 FOR UPDATE', [discussion.room_id])
      ).rows[0]!;
      await tx.query(
        `INSERT INTO social_room_members(room_id,user_id,status,since_seq,cleared_seq,read_seq) VALUES($1,$2,'active',$3,$3,$3)
     ON CONFLICT(room_id,user_id) DO UPDATE SET status='active',since_seq=$3,cleared_seq=$3,read_seq=$3 WHERE social_room_members.status<>'active'`,
        [discussion.room_id, actor, r.seq],
      );
      return { id: discussion.room_id };
    }),
  );
  const transferInput = z.object({
    project: id,
    messages: z
      .array(id)
      .min(1)
      .max(50)
      .transform((v) => [...new Set(v)]),
    kind: z.enum(['note', 'task', 'assistant']),
    title,
    signature: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  });
  app.post('/v1/social/rooms/:id/transfers', (req) =>
    write(db, req, async (tx, actor) => {
      const room = param(req),
        b = transferInput.parse(req.body),
        s = await snapshot(tx, room, b.project, actor, b.messages, b.kind, b.title);
      if (!b.signature)
        return {
          signature: s.signature,
          recipients: s.recipients,
          projectTitle: s.projectTitle,
          messages: s.messages.map((x) => ({ id: x.id, name: x.display_name, text: x.body })),
          kind: b.kind,
          title: b.title,
        };
      if (b.signature !== s.signature) throw conflict('消息或接收范围已改变，请重新预览');
      const prior = (
        await tx.query(
          "SELECT id,state FROM social_transfers WHERE creator=$1 AND room_id=$2 AND signature=$3 AND state<>'declined' AND expires_at>now() ORDER BY created_at DESC LIMIT 1",
          [actor, room, s.signature],
        )
      ).rows[0];
      if (prior) return prior;
      const transfer = (
        await tx.query(
          'INSERT INTO social_transfers(room_id,creator,project_id,kind,title,message_ids,signature,recipient_names) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb) RETURNING id,state',
          [
            room,
            actor,
            b.project,
            b.kind,
            b.title,
            b.messages,
            s.signature,
            JSON.stringify(s.recipients),
          ],
        )
      ).rows[0]!;
      for (const author of new Set(s.messages.map((x) => x.sender)))
        await tx.query(
          'INSERT INTO social_transfer_authors(transfer_id,actor,consented) VALUES($1,$2,$3)',
          [transfer.id, author, actor === author],
        );
      return transfer;
    }),
  );
  app.get('/v1/social/rooms/:id/transfers', async (req) => {
    const actor = requireUser(req).id,
      room = param(req);
    await roomAccess(db, room, actor);
    return {
      items: (
        await db.query(
          `SELECT t.id,t.creator,t.kind,t.title,COALESCE((SELECT jsonb_agg(jsonb_build_object('name',u.display_name,'text',x.body) ORDER BY x.seq) FROM social_messages x JOIN users u ON u.id=x.sender JOIN social_room_members rm ON rm.room_id=x.room_id AND rm.user_id=$2 AND rm.status='active' WHERE x.id=ANY(t.message_ids) AND x.room_id=t.room_id AND x.withdrawn_at IS NULL AND x.seq>greatest(rm.cleared_seq,rm.since_seq) AND NOT social_blocked($2,x.sender) AND (t.creator=$2 OR x.sender=$2)),'[]'::jsonb) AS excerpts,t.recipient_names,t.state,t.result_id,t.expires_at,a.consented,
     NOT EXISTS(SELECT 1 FROM social_transfer_authors x WHERE x.transfer_id=t.id AND NOT x.consented) AS ready
     FROM social_transfers t LEFT JOIN social_transfer_authors a ON a.transfer_id=t.id AND a.actor=$2
     WHERE t.room_id=$1 AND (t.creator=$2 OR a.actor=$2) AND NOT social_blocked(t.creator,$2) AND t.expires_at>now() AND t.state='pending'
     ORDER BY t.created_at DESC LIMIT 40`,
          [room, actor],
        )
      ).rows,
    };
  });
  app.post('/v1/social/rooms/:id/transfers/:transfer', (req) =>
    write(db, req, async (tx, actor) => {
      const room = param(req),
        key = param(req, 'transfer'),
        action = z
          .object({ action: z.enum(['approve', 'decline', 'commit']) })
          .parse(req.body).action;
      await roomAccess(tx, room, actor, true);
      const tr = (
        await tx.query(
          `SELECT t.* FROM social_transfers t WHERE t.id=$1 AND t.room_id=$2 AND t.expires_at>now() AND NOT social_blocked(t.creator,$3)
     AND (t.creator=$3 OR EXISTS(SELECT 1 FROM social_transfer_authors a WHERE a.transfer_id=t.id AND a.actor=$3)) FOR UPDATE`,
          [key, room, actor],
        )
      ).rows[0];
      if (!tr) throw invisible();
      if (action === 'commit' && tr.creator !== actor) throw denied();
      if (tr.state === 'committed' && action === 'commit') {
        await projectAccess(tx, tr.project_id, actor);
        return { id: tr.result_id, projectId: tr.project_id, kind: tr.kind };
      }
      if (tr.state !== 'pending') throw conflict('申请已处理');
      if (action === 'decline') {
        await tx.query("UPDATE social_transfers SET state='declined' WHERE id=$1", [key]);
        return { state: 'declined' };
      }
      const s = await snapshot(
        tx,
        room,
        tr.project_id,
        tr.creator,
        tr.message_ids,
        tr.kind,
        tr.title,
      );
      if (s.signature !== tr.signature) throw conflict('消息或接收范围已改变，请重新预览');
      if (action === 'approve') {
        if (
          !(
            await tx.query(
              'UPDATE social_transfer_authors SET consented=true WHERE transfer_id=$1 AND actor=$2',
              [key, actor],
            )
          ).rowCount
        )
          throw denied();
        return { state: 'pending' };
      }
      const missing = await tx.query(
        `SELECT 1 FROM social_transfer_authors a WHERE a.transfer_id=$1 AND (NOT a.consented OR NOT EXISTS(
     SELECT 1 FROM social_room_members m WHERE m.room_id=$2 AND m.user_id=a.actor AND m.status='active' AND social_room_allowed($2,a.actor)))`,
        [key, room],
      );
      if (missing.rowCount) throw conflict('仍在等待消息作者授权');
      let result: string;
      if (tr.kind === 'task') {
        result = (
          await tx.query(
            'INSERT INTO tasks(project_id,title,description,author_id) VALUES($1,$2,$3,$4) RETURNING id',
            [tr.project_id, tr.title, s.body, actor],
          )
        ).rows[0]!.id;
        await emit(tx, s.space, tr.project_id, 'task.created', result);
      } else {
        // Copy into literal paragraphs. Message text must never create an embedded office block or a live reference.
        const body = s.body
          .split(/\r\n?|\n/)
          .map((line) => '> ' + line)
          .join('\n');
        if (body.length > 100000) throw conflict('所选内容超过目标文件长度');
        result = (
          await tx.query(
            'INSERT INTO documents(project_id,title,body,author_id) VALUES($1,$2,$3,$4) RETURNING id',
            [tr.project_id, tr.title, body, actor],
          )
        ).rows[0]!.id;
        await tx.query(
          'INSERT INTO document_versions(document_id,version,title,body,author_id) VALUES($1,1,$2,$3,$4)',
          [result, tr.title, body, actor],
        );
        await emit(tx, s.space, tr.project_id, 'document.created', result);
      }
      await tx.query("UPDATE social_transfers SET state='committed',result_id=$2 WHERE id=$1", [
        key,
        result,
      ]);
      return { id: result, projectId: tr.project_id, kind: tr.kind };
    }),
  );
}
