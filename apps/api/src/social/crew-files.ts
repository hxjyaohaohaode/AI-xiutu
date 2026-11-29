import { emit, type Database, type Queryable } from '@ai-xiutu/db';
import { rebaseDocumentFormat } from '@ai-xiutu/contracts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, id, lockProjectMutation, projectAccess, requireUser, title } from '../core.js';
import { documentDto, validateDocumentContent } from '../document-content.js';
import { referencedAssetIds } from '../document-sharing.js';
import { conflict, denied, invisible, param, version, write } from './access.js';
import { getCrew } from './crew.js';

async function permission(tx: Queryable, crew: string, doc: string, actor: string, lock = false) {
  const c = await getCrew(tx, crew, actor, lock);
  if (!c.joined) throw invisible();
  const hint = (
    await tx.query(
      'SELECT d.project_id,g.issuer FROM crew_file_grants g JOIN documents d ON d.id=g.document_id WHERE g.crew_id=$1 AND g.document_id=$2 AND g.user_id=$3 AND g.issuer=$4',
      [crew, doc, actor, c.owner_id],
    )
  ).rows[0];
  if (!hint) throw invisible();
  try {
    if (lock) await lockProjectMutation(tx, hint.project_id, hint.issuer, undefined, 'admin');
    else await projectAccess(tx, hint.project_id, hint.issuer, 'admin');
  } catch (e) {
    if (e instanceof HttpError && [401, 403, 404].includes(e.statusCode)) throw invisible();
    throw e;
  }
  const r = (
    await tx.query(
      `SELECT d.*,g.permission,g.issuer,p.space_id FROM crew_file_grants g JOIN documents d ON d.id=g.document_id
    JOIN projects p ON p.id=d.project_id AND p.deleted_at IS NULL WHERE g.crew_id=$1 AND d.id=$2 AND g.user_id=$3 AND g.issuer=$4 ${lock ? 'FOR UPDATE OF d,g' : ''}`,
      [crew, doc, actor, c.owner_id],
    )
  ).rows[0];
  if (!r) throw invisible();
  return r;
}
export function registerCrewFiles(app: FastifyInstance, db: Database) {
  app.put('/v1/social/crews/:id/grants', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        c = await getCrew(tx, key, actor, true);
      if (c.owner_id !== actor) throw denied();
      const b = z
        .object({
          target: id,
          document: id,
          permission: z.enum(['read', 'comment', 'edit', 'revoke']),
        })
        .parse(req.body);
      if (b.permission === 'revoke') {
        await tx.query(
          'DELETE FROM crew_file_grants WHERE crew_id=$1 AND document_id=$2 AND user_id=$3',
          [key, b.document, b.target],
        );
        return { ok: true };
      }
      if (
        !(
          await tx.query(
            'SELECT 1 FROM crew_members WHERE crew_id=$1 AND user_id=$2 AND active AND NOT social_blocked($2,$3)',
            [key, b.target, actor],
          )
        ).rowCount
      )
        throw invisible();
      const d = (await tx.query('SELECT project_id FROM documents WHERE id=$1', [b.document]))
        .rows[0];
      if (!d) throw invisible();
      await lockProjectMutation(tx, d.project_id, actor, undefined, 'admin');
      await tx.query(
        `INSERT INTO crew_file_grants(crew_id,document_id,user_id,issuer,permission) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(crew_id,document_id,user_id) DO UPDATE SET permission=excluded.permission,issuer=excluded.issuer`,
        [key, b.document, b.target, actor, b.permission],
      );
      return { ok: true };
    }),
  );
  app.get('/v1/social/crews/:id/files', async (req) => {
    const actor = requireUser(req).id,
      key = param(req),
      c = await getCrew(db, key, actor);
    if (!c.joined) throw invisible();
    const grants = (
      await db.query(
        `SELECT g.document_id,g.user_id,g.permission FROM crew_file_grants g WHERE g.crew_id=$1 AND ($2=$3::uuid OR g.user_id=$2)`,
        [key, actor, c.owner_id],
      )
    ).rows;
    const items = [];
    for (const g of grants) {
      try {
        const d = await permission(db, key, g.document_id, g.user_id);
        items.push({ ...g, title: d.title });
      } catch (e) {
        if (e instanceof HttpError && e.statusCode === 404) continue;
        throw e;
      }
    }
    return { items };
  });
  app.get('/v1/social/crews/:id/files/:file', async (req) => {
    const actor = requireUser(req).id,
      key = param(req),
      doc = param(req, 'file'),
      d = await permission(db, key, doc, actor);
    return {
      document: documentDto(d),
      permission: d.permission,
      comments: (
        await db.query(
          'SELECT c.id,c.body,u.display_name,c.created_at FROM crew_file_comments c JOIN users u ON u.id=c.author WHERE c.crew_id=$1 AND c.document_id=$2 AND NOT social_blocked($3,c.author) ORDER BY c.created_at LIMIT 200',
          [key, doc, actor],
        )
      ).rows,
    };
  });
  app.post('/v1/social/crews/:id/files/:file/comments', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        doc = param(req, 'file'),
        d = await permission(tx, key, doc, actor, true);
      if (d.permission === 'read') throw denied();
      const b = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
      return (
        await tx.query(
          'INSERT INTO crew_file_comments(crew_id,document_id,author,body) VALUES($1,$2,$3,$4) RETURNING id',
          [key, doc, actor, b.body],
        )
      ).rows[0];
    }),
  );
  app.patch('/v1/social/crews/:id/files/:file', (req) =>
    write(db, req, async (tx, actor) => {
      const key = param(req),
        doc = param(req, 'file'),
        d = await permission(tx, key, doc, actor, true);
      if (d.permission !== 'edit') throw denied();
      const b = z
        .object({ title, body: z.string().max(100000), expectedVersion: version })
        .parse(req.body);
      if (d.version !== b.expectedVersion) throw conflict('文件已被其他成员更新');
      const current = referencedAssetIds(d.body);
      for (const asset of referencedAssetIds(b.body)) if (!current.has(asset)) throw denied();
      await validateDocumentContent(tx, d.project_id, b.body);
      const format = rebaseDocumentFormat(d.body, b.body, d.formatting);
      const row = (
        await tx.query(
          'UPDATE documents SET title=$2,body=$3,formatting=$4,version=version+1,updated_at=clock_timestamp() WHERE id=$1 RETURNING *',
          [doc, b.title, b.body, format],
        )
      ).rows[0]!;
      await tx.query(
        'INSERT INTO document_versions(document_id,version,title,body,author_id,formatting) VALUES($1,$2,$3,$4,$5,$6)',
        [doc, row.version, row.title, row.body, actor, row.formatting],
      );
      await emit(tx, d.space_id, d.project_id, 'document.updated', doc);
      return { document: documentDto(row) };
    }),
  );
}
