import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { transaction, type Database } from '@ai-xiutu/db';
import {
  personalSheetViewSchema,
  readProjectSheet,
  sheetViewFits,
} from '@ai-xiutu/contracts/office-data';
import { hash, HttpError, id, lockProjectMutation, projectAccess, requireUser } from './core.js';

export function registerSheetPersonalViews(app: FastifyInstance, db: Database) {
  const route = '/v1/documents/:id/my-sheet-view';
  app.get(route, async (req, reply) => {
    const user = requireUser(req);
    const { id: doc } = z.object({ id }).parse(req.params);
    reply.header('Cache-Control', 'private, no-store');
    return transaction(db, async (tx) => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const row = (await tx.query('SELECT project_id,body FROM documents WHERE id=$1', [doc]))
        .rows[0];
      if (!row) throw new HttpError(404, 'DOCUMENT_NOT_FOUND', '文档不存在');
      await projectAccess(tx, row.project_id, user.id);
      if (!readProjectSheet(row.body))
        throw new HttpError(409, 'NOT_A_WORKSHEET', '此文档不是工作表');
      return {
        view:
          (
            await tx.query(
              'SELECT version,settings FROM sheet_personal_views WHERE document_id=$1 AND actor_id=$2',
              [doc, user.id],
            )
          ).rows[0] ?? null,
      };
    });
  });
  app.put(route, async (req, reply) => {
    const user = requireUser(req);
    const { id: doc } = z.object({ id }).parse(req.params);
    const { expectedVersion, settings } = z
      .object({
        expectedVersion: z.number().int().min(0).max(2147483646),
        settings: personalSheetViewSchema,
      })
      .strict()
      .parse(req.body);
    reply.header('Cache-Control', 'private, no-store');
    return transaction(db, async (tx) => {
      const hint = (await tx.query('SELECT project_id FROM documents WHERE id=$1', [doc])).rows[0];
      if (!hint) throw new HttpError(404, 'DOCUMENT_NOT_FOUND', '文档不存在');
      const project = await lockProjectMutation(
        tx,
        hint.project_id,
        user.id,
        hash(req.cookies.xiutu_session ?? ''),
        'read',
      );
      const row = (
        await tx.query('SELECT body FROM documents WHERE id=$1 AND project_id=$2 FOR SHARE', [
          doc,
          project.id,
        ])
      ).rows[0];
      const sheet = row && readProjectSheet(row.body);
      if (!sheet || !sheetViewFits(settings, sheet.table.headers.length))
        throw new HttpError(409, 'SHEET_COLUMNS_CHANGED', '数据列已变化，请重新选择');
      const saved =
        expectedVersion === 0
          ? await tx.query(
              'INSERT INTO sheet_personal_views(document_id,actor_id,version,settings) VALUES($1,$2,1,$3) ON CONFLICT DO NOTHING RETURNING version,settings',
              [doc, user.id, settings],
            )
          : await tx.query(
              'UPDATE sheet_personal_views SET version=version+1,settings=$4 WHERE document_id=$1 AND actor_id=$2 AND version=$3 RETURNING version,settings',
              [doc, user.id, expectedVersion, settings],
            );
      if (!saved.rowCount)
        throw new HttpError(409, 'VIEW_VERSION_CONFLICT', '个人视图已在其他窗口更改');
      return { view: saved.rows[0] };
    });
  });
}
