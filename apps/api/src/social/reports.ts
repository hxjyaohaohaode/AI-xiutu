import type { Database } from '@ai-xiutu/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hash, id, lockOperatorSession, requireOperator, requireUser } from '../core.js';
import { conflict, denied, invisible, param, reachable, visiblePost, write } from './access.js';
import { getCrew } from './crew.js';
import { visibleMessage } from './messages.js';
export function registerReports(app: FastifyInstance, db: Database) {
  for (const route of ['reports', 'report-preview'])
    app.post('/v1/social/' + route, (req) =>
      write(db, req, async (tx, actor) => {
        const b = z
          .object({
            kind: z.enum(['message', 'post', 'comment', 'profile', 'crew']),
            target: id,
            context: id.optional(),
            category: z.enum(['harassment', 'privacy', 'spam', 'copyright', 'other']).optional(),
            reason: z.string().trim().min(2).max(1200).optional(),
            includeContent: z.boolean().default(false),
            evidenceHash: z
              .string()
              .regex(/^[a-f0-9]{64}$/)
              .optional(),
          })
          .parse(req.body);
        let subject: string, excerpt: string;
        if (b.kind === 'message') {
          if (!b.context) throw invisible();
          const m = await visibleMessage(tx, b.context, b.target, actor);
          subject = m.sender;
          excerpt = m.body;
        } else if (b.kind === 'post') {
          const p = await visiblePost(tx, b.target, actor, true);
          subject = p.author;
          excerpt = [p.title, p.body].filter(Boolean).join('\n');
        } else if (b.kind === 'comment') {
          if (!b.context) throw invisible();
          const p = await visiblePost(tx, b.context, actor);
          const c = (
            await tx.query(
              `SELECT body,author FROM community_comments WHERE id=$1 AND post_id=$2 AND NOT deleted AND NOT moderated AND NOT social_blocked(author,$3)
        AND ($4<>'moment' OR author=$3 OR author=$5 OR social_friends(author,$3))`,
              [b.target, p.id, actor, p.kind, p.author],
            )
          ).rows[0];
          if (!c) throw invisible();
          subject = c.author;
          excerpt = c.body;
        } else if (b.kind === 'crew') {
          const c = await getCrew(tx, b.target, actor);
          subject = c.owner_id;
          excerpt = c.title + '\n' + c.summary;
        } else {
          await reachable(tx, actor, b.target);
          const p = (
            await tx.query(
              'SELECT u.display_name FROM users u LEFT JOIN creator_profiles c ON c.user_id=u.id WHERE u.id=$1 AND (coalesce(c.discoverable,true) OR social_friends($1,$2))',
              [b.target, actor],
            )
          ).rows[0];
          if (!p) throw invisible();
          subject = b.target;
          excerpt = p.display_name;
        }
        if (actor === subject) throw denied();
        const evidence = excerpt.slice(0, 2000),
          evidenceHash = hash(
            JSON.stringify([actor, b.kind, b.target, b.context ?? null, subject, evidence]),
          );
        if (route === 'report-preview') return { excerpt: evidence, evidenceHash };
        if (!b.category || !b.reason) throw conflict('请填写举报原因');
        if (b.includeContent && b.evidenceHash !== evidenceHash)
          throw conflict('所选证据已改变，请重新预览');
        return (
          await tx.query(
            'INSERT INTO community_cases(reporter,subject,kind,target,category,reason,evidence) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING id,state',
            [
              actor,
              subject,
              b.kind,
              b.target,
              b.category,
              b.reason,
              JSON.stringify(
                b.includeContent ? [{ kind: b.kind, excerpt: excerpt.slice(0, 2000) }] : [],
              ),
            ],
          )
        ).rows[0];
      }),
    );
  app.get('/v1/social/reports', async (req) => {
    const actor = requireUser(req).id;
    return {
      items: (
        await db.query(
          `SELECT id,kind,category,state,reporter=$1 AS mine,review_reason,review_result,created_at FROM community_cases
      WHERE reporter=$1 OR (subject=$1 AND state IN ('upheld','appealed','reversed','confirmed')) ORDER BY created_at DESC LIMIT 100`,
          [actor],
        )
      ).rows,
    };
  });
  app.get('/v1/ops/community-cases', async (req) => {
    requireOperator(req);
    return {
      items: (
        await db.query(
          'SELECT id,kind,category,reason,evidence,state,review_reason,appeal,review_result,created_at FROM community_cases ORDER BY created_at DESC LIMIT 150',
        )
      ).rows,
    };
  });
  app.post('/v1/social/reports/:id/appeal', (req) =>
    write(db, req, async (tx, actor) => {
      const reason = z
        .object({ reason: z.string().trim().min(2).max(1200) })
        .parse(req.body).reason;
      const result = await tx.query(
        "UPDATE community_cases SET state='appealed',appeal=$3,updated_at=now() WHERE id=$1 AND ((reporter=$2 AND state='dismissed') OR (subject=$2 AND state='upheld')) RETURNING state",
        [param(req), actor, reason],
      );
      if (!result.rowCount) throw invisible();
      return result.rows[0];
    }),
  );
  app.put('/v1/ops/community-cases/:id', (req) =>
    write(db, req, async (tx, actor) => {
      requireOperator(req);
      await lockOperatorSession(tx, actor, req.cookies.xiutu_session ?? '');
      const key = param(req),
        b = z
          .object({
            decision: z.enum(['dismiss', 'uphold', 'reverse', 'confirm']),
            reason: z.string().trim().min(2).max(1000),
          })
          .parse(req.body);
      const c = (await tx.query('SELECT * FROM community_cases WHERE id=$1 FOR UPDATE', [key]))
        .rows[0];
      if (!c) throw invisible();
      if ([c.reporter, c.subject].includes(actor)) throw denied();
      const second = b.decision === 'reverse' || b.decision === 'confirm';
      if (second ? c.state !== 'appealed' || c.reviewer === actor : c.state !== 'open')
        throw conflict('本次审核的状态或人员不符合要求');
      const state = {
        dismiss: 'dismissed',
        uphold: 'upheld',
        reverse: 'reversed',
        confirm: 'confirmed',
      }[b.decision];
      if (second)
        await tx.query(
          'UPDATE community_cases SET state=$2,second_reviewer=$3,review_result=$4,updated_at=now() WHERE id=$1',
          [key, state, actor, b.reason],
        );
      else
        await tx.query(
          "UPDATE community_cases SET state=$2,reviewer=$3,review_reason=$4,initial_upheld=($2='upheld'),updated_at=now() WHERE id=$1",
          [key, state, actor, b.reason],
        );
      if (c.kind === 'post' || c.kind === 'comment') {
        const table = c.kind === 'post' ? 'community_posts' : 'community_comments';
        await tx.query('SELECT id FROM ' + table + ' WHERE id=$1 FOR UPDATE', [c.target]);
        await tx.query(
          `UPDATE ${table} SET moderated=EXISTS(SELECT 1 FROM community_cases k WHERE k.target=$1 AND k.kind=$2 AND
        (k.state='upheld' OR (k.state IN ('appealed','confirmed') AND k.initial_upheld) OR (k.state='reversed' AND NOT k.initial_upheld))) WHERE id=$1`,
          [c.target, c.kind],
        );
      }
      return { state };
    }),
  );
}
