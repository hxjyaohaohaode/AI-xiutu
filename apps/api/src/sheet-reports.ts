import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { rebaseDocumentFormat } from '@ai-xiutu/contracts';
import {
  pivotReport,
  pivotSpecSchema,
  readProjectSheet,
  type PivotSpec,
} from '@ai-xiutu/contracts/office-data';
import { transaction, emit, type Database, type Queryable } from '@ai-xiutu/db';
import {
  assertVersion,
  hash,
  HttpError,
  id,
  lockProjectMutation,
  projectAccess,
  requireUser,
  title,
} from './core.js';
import { documentDto, validateDocumentContent } from './document-content.js';

const version = z.number().int().positive();
const request = z
  .object({ requestId: id, expectedVersion: version, title, definition: pivotSpecSchema })
  .strict();
const missing = () => new HttpError(404, 'DOCUMENT_NOT_FOUND', '文档不存在');

async function projectOf(tx: Queryable, docId: string) {
  const row = (await tx.query('SELECT project_id FROM documents WHERE id=$1', [docId])).rows[0];
  if (!row) throw missing();
  return row.project_id as string;
}
function generate(body: string, definition: PivotSpec, revision: number, time: string) {
  const sheet = readProjectSheet(body);
  if (!sheet) throw new HttpError(409, 'NOT_A_WORKSHEET', '来源已不再是工作表');
  try {
    return pivotReport(sheet.table, definition, revision, time);
  } catch (e) {
    throw new HttpError(
      422,
      'SUMMARY_FIELDS_INVALID',
      e instanceof Error ? e.message : '无法汇总工作表',
    );
  }
}

export function registerSheetReports(app: FastifyInstance, db: Database) {
  const route = '/v1/documents/:id/summary-reports';
  app.get(route, async (req, reply) => {
    const actor = requireUser(req),
      params = z.object({ id }).parse(req.params);
    reply.header('Cache-Control', 'private, no-store');
    return transaction(db, async (tx) => {
      await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const project = await projectOf(tx, params.id);
      await projectAccess(tx, project, actor.id);
      const result = await tx.query(
        'SELECT r.id,r.title,r.version,s.id AS "sourceId",s.title AS "sourceTitle",s.version AS "currentSourceVersion",b.source_version AS "sourceVersion",b.definition,b.generated_at AS "generatedAt" FROM sheet_reports b JOIN documents r ON r.id=b.report_id JOIN documents s ON s.id=b.source_id WHERE s.project_id=$1 AND r.project_id=$1 AND (r.id=$2 OR s.id=$2) ORDER BY b.generated_at DESC,r.id',
        [project, params.id],
      );
      return { reports: result.rows };
    });
  });
  app.post(route, async (req, reply) => {
    const actor = requireUser(req),
      params = z.object({ id }).parse(req.params),
      data = request.parse(req.body);
    const digest = hash(JSON.stringify([data.expectedVersion, data.title, data.definition]));
    reply.header('Cache-Control', 'private, no-store');
    const result = await transaction(db, async (tx) => {
      const project = await lockProjectMutation(
        tx,
        await projectOf(tx, params.id),
        actor.id,
        hash(req.cookies.xiutu_session ?? ''),
      );
      const source = (
        await tx.query('SELECT * FROM documents WHERE id=$1 AND project_id=$2 FOR UPDATE', [
          params.id,
          project.id,
        ])
      ).rows[0];
      if (!source) throw missing();
      const prior = (
        await tx.query(
          'SELECT r.*,b.request_hash FROM sheet_reports b JOIN documents r ON r.id=b.report_id WHERE b.source_id=$1 AND b.author_id=$2 AND b.request_id=$3 AND r.project_id=$4',
          [source.id, actor.id, data.requestId, project.id],
        )
      ).rows[0];
      if (prior) {
        if (prior.request_hash !== digest)
          throw new HttpError(409, 'SUMMARY_REQUEST_CHANGED', '此创建编号已用于另一份汇总');
        return { document: documentDto(prior), replayed: true };
      }
      assertVersion(source.version, data.expectedVersion);
      const at = new Date().toISOString();
      const body = generate(source.body, data.definition, source.version, at);
      await validateDocumentContent(tx, project.id, body);
      const doc = (
        await tx.query(
          'INSERT INTO documents(project_id,title,body,author_id) VALUES($1,$2,$3,$4) RETURNING *',
          [project.id, data.title, body, actor.id],
        )
      ).rows[0]!;
      await tx.query(
        'INSERT INTO document_versions(document_id,version,title,body,author_id) VALUES($1,1,$2,$3,$4)',
        [doc.id, doc.title, body, actor.id],
      );
      await tx.query(
        'INSERT INTO sheet_reports(report_id,source_id,author_id,request_id,request_hash,definition,source_version,generated_section,generated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [
          doc.id,
          source.id,
          actor.id,
          data.requestId,
          digest,
          data.definition,
          source.version,
          body,
          at,
        ],
      );
      await emit(tx, project.space_id, project.id, 'document.created', doc.id);
      return { document: documentDto(doc), replayed: false };
    });
    return reply.code(result.replayed ? 200 : 201).send(result);
  });
  app.post('/v1/documents/:id/refresh-summary', async (req, reply) => {
    const actor = requireUser(req),
      params = z.object({ id }).parse(req.params);
    const data = z
      .object({ expectedVersion: version, sourceVersion: version })
      .strict()
      .parse(req.body);
    reply.header('Cache-Control', 'private, no-store');
    return transaction(db, async (tx) => {
      const project = await lockProjectMutation(
        tx,
        await projectOf(tx, params.id),
        actor.id,
        hash(req.cookies.xiutu_session ?? ''),
      );
      const binding = (
        await tx.query(
          'SELECT b.* FROM sheet_reports b JOIN documents r ON r.id=b.report_id AND r.project_id=$2 WHERE b.report_id=$1 FOR UPDATE OF b',
          [params.id, project.id],
        )
      ).rows[0];
      if (!binding) throw missing();
      const source = (
        await tx.query(
          'SELECT body,version FROM documents WHERE id=$1 AND project_id=$2 FOR SHARE',
          [binding.source_id, project.id],
        )
      ).rows[0];
      const doc = (
        await tx.query('SELECT * FROM documents WHERE id=$1 AND project_id=$2 FOR UPDATE', [
          params.id,
          project.id,
        ])
      ).rows[0];
      if (!source || !doc) throw missing();
      assertVersion(source.version, data.sourceVersion);
      assertVersion(doc.version, data.expectedVersion);
      if (source.version === binding.source_version)
        return { document: documentDto(doc), changed: false };
      const previous = String(binding.generated_section),
        offset = String(doc.body).indexOf(previous);
      if (offset < 0 || doc.body.indexOf(previous, offset + previous.length) !== -1)
        throw new HttpError(409, 'SUMMARY_EDITED', '汇总区域已被编辑，请保留原稿并另建周报。');
      const at = new Date().toISOString(),
        next = generate(source.body, pivotSpecSchema.parse(binding.definition), source.version, at);
      const body = doc.body.slice(0, offset) + next + doc.body.slice(offset + previous.length);
      if (body.length > 100000)
        throw new HttpError(422, 'SUMMARY_TOO_LARGE', '文档内容超过保存范围。');
      const formatting = rebaseDocumentFormat(doc.body, body, doc.formatting);
      await validateDocumentContent(tx, project.id, body);
      const saved = (
        await tx.query(
          'UPDATE documents SET body=$2,formatting=$3,version=version+1,updated_at=clock_timestamp() WHERE id=$1 RETURNING *',
          [doc.id, body, formatting],
        )
      ).rows[0]!;
      await tx.query(
        'INSERT INTO document_versions(document_id,version,title,body,author_id,formatting) VALUES($1,$2,$3,$4,$5,$6)',
        [doc.id, saved.version, doc.title, body, actor.id, formatting],
      );
      await tx.query(
        'UPDATE sheet_reports SET source_version=$2,generated_section=$3,generated_at=$4 WHERE report_id=$1',
        [doc.id, source.version, next, at],
      );
      await emit(tx, project.space_id, project.id, 'document.updated', doc.id);
      return { document: documentDto(saved), changed: true };
    });
  });
}
