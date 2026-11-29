import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { transaction, type Database } from '@ai-xiutu/db';
import { HttpError, hash, id, lockProjectMutation, projectAccess, requireUser } from './core.js';

const pair = z.object({ id, documentId: id }).strict();
const page = z
  .object({ after: id.optional(), limit: z.coerce.number().int().min(1).max(100).default(50) })
  .strict();

export function registerDocumentCollections(app: FastifyInstance, db: Database) {
  app.get('/v1/projects/:id/document-collections', async (req, reply) => {
    const actor = requireUser(req).id;
    const { id: projectId } = z.object({ id }).parse(req.params);
    const { after, limit } = page.parse(req.query);
    reply.header('Cache-Control', 'private, no-store');
    return transaction(db, async (tx) => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await projectAccess(tx, projectId, actor);
      // Filter before pagination. Even counts and cursor positions must exclude inaccessible sources.
      const { rows } = await tx.query(
        `SELECT d.id,d.project_id AS "projectId",d.title,d.version,p.title AS "projectTitle"
         FROM document_collections c JOIN documents d ON d.id=c.document_id
         JOIN projects p ON p.id=d.project_id AND p.deleted_at IS NULL JOIN spaces s ON s.id=p.space_id
         WHERE c.project_id=$1 AND ($3::uuid IS NULL OR d.id>$3)
           AND (EXISTS (SELECT 1 FROM memberships m WHERE m.space_id=p.space_id AND m.user_id=$2)
             OR EXISTS (SELECT 1 FROM share_grants g WHERE g.project_id=p.id AND g.target_user_id=$2
               AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND
               ((g.mode='reference' AND (s.sharing_policy->>'allowReference')::boolean)
                OR (g.mode='copy' AND (s.sharing_policy->>'allowCopy')::boolean))))
         ORDER BY d.id LIMIT $4`,
        [projectId, actor, after ?? null, limit + 1],
      );
      return {
        documents: rows.slice(0, limit),
        next: rows.length > limit ? rows[limit - 1]!.id : null,
      };
    });
  });

  app.put('/v1/projects/:id/document-collections/:documentId', async (req, reply) => {
    const actor = requireUser(req).id;
    const { id: target, documentId } = pair.parse(req.params);
    z.object({})
      .strict()
      .parse(req.body ?? {});
    await transaction(db, async (tx) => {
      await lockProjectMutation(tx, target, actor, hash(req.cookies.xiutu_session ?? ''));
      const doc = (await tx.query('SELECT project_id FROM documents WHERE id=$1', [documentId]))
        .rows[0];
      if (!doc) throw new HttpError(404, 'DOCUMENT_NOT_FOUND', '文件不存在或无权访问');
      await projectAccess(tx, doc.project_id, actor);
      if (doc.project_id === target)
        throw new HttpError(409, 'ALREADY_IN_HOME', '文件已保存在当前项目');
      await tx.query(
        'INSERT INTO document_collections(project_id,document_id,created_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [target, documentId, actor],
      );
    });
    return reply.code(204).send();
  });

  app.delete('/v1/projects/:id/document-collections/:documentId', async (req, reply) => {
    const actor = requireUser(req).id;
    const { id: target, documentId } = pair.parse(req.params);
    await transaction(db, async (tx) => {
      await lockProjectMutation(tx, target, actor, hash(req.cookies.xiutu_session ?? ''));
      await tx.query('DELETE FROM document_collections WHERE project_id=$1 AND document_id=$2', [
        target,
        documentId,
      ]);
    });
    return reply.code(204).send();
  });
}
