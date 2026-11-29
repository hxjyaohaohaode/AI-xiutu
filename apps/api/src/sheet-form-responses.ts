import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { emit, transaction, type Database } from '@ai-xiutu/db';
import { rebaseDocumentFormat } from '@ai-xiutu/contracts';
import { addProjectRecord, formValues, readProjectSheet } from '@ai-xiutu/contracts/office-data';
import { assertVersion, hash, HttpError, id, lockProjectMutation, requireUser } from './core.js';
import { documentDto, validateDocumentContent } from './document-content.js';

const payload = z
  .object({
    formId: id,
    requestId: id,
    expectedVersion: z.number().int().positive(),
    answers: z
      .record(z.string().regex(/^(0|[1-9]\d{0,2})$/), z.string().max(32767))
      .refine((v) => Object.keys(v).length <= 64),
  })
  .strict();

export function registerSheetFormResponses(app: FastifyInstance, db: Database) {
  app.post('/v1/documents/:id/form-responses', async (req, reply) => {
    const user = requireUser(req);
    const { id: documentId } = z.object({ id }).parse(req.params);
    const body = payload.parse(req.body);
    const fingerprint = hash(
      JSON.stringify([
        body.formId,
        Object.entries(body.answers).sort(([a], [b]) => Number(a) - Number(b)),
      ]),
    );
    reply.header('Cache-Control', 'private, no-store');
    return transaction(db, async (tx) => {
      const hint = (await tx.query('SELECT project_id FROM documents WHERE id=$1', [documentId]))
        .rows[0];
      if (!hint) throw new HttpError(404, 'DOCUMENT_NOT_FOUND', '文档不存在');
      const project = await lockProjectMutation(
        tx,
        hint.project_id,
        user.id,
        hash(req.cookies.xiutu_session ?? ''),
        'read',
      );
      if (
        !(
          await tx.query('SELECT 1 FROM memberships WHERE space_id=$1 AND user_id=$2 FOR SHARE', [
            project.space_id,
            user.id,
          ])
        ).rowCount
      )
        throw new HttpError(403, 'FORM_MEMBERS_ONLY', '仅限本空间成员提交');
      const row = (
        await tx.query('SELECT * FROM documents WHERE id=$1 AND project_id=$2 FOR UPDATE', [
          documentId,
          project.id,
        ])
      ).rows[0];
      if (!row) throw new HttpError(404, 'DOCUMENT_NOT_FOUND', '文档不存在');
      const prior = (
        await tx.query(
          'SELECT request_hash,document_version FROM sheet_form_responses WHERE document_id=$1 AND actor_id=$2 AND request_id=$3',
          [documentId, user.id, body.requestId],
        )
      ).rows[0];
      if (prior) {
        if (prior.request_hash !== fingerprint)
          throw new HttpError(409, 'FORM_REQUEST_CHANGED', '提交编号已用于不同回答');
        return {
          document: documentDto(row),
          acceptedVersion: prior.document_version,
          replayed: true,
        };
      }
      const sheet = readProjectSheet(row.body),
        form = sheet?.view?.form;
      if (!sheet || !form?.collecting || form.id !== body.formId)
        throw new HttpError(409, 'FORM_CLOSED', '此表单已停止收集');
      if (form.closesAt && Date.parse(form.closesAt) <= Date.now())
        throw new HttpError(409, 'FORM_CLOSED', '此表单已截止');
      const counts = (
        await tx.query(
          'SELECT count(*) AS total, count(*) FILTER (WHERE actor_id=$3) AS own FROM sheet_form_responses WHERE document_id=$1 AND form_id=$2',
          [documentId, form.id, user.id],
        )
      ).rows[0]!;
      if (form.once && Number(counts.own))
        throw new HttpError(409, 'FORM_ALREADY_SUBMITTED', '你已经提交过这份表单');
      if (form.capacity && Number(counts.total) >= form.capacity)
        throw new HttpError(409, 'FORM_FULL', '收集名额已满');
      assertVersion(row.version, body.expectedVersion);
      const answer = formValues(form, sheet.table.headers.length, body.answers);
      if ('error' in answer)
        throw new HttpError(400, 'FORM_ANSWER_INVALID', answer.error, { column: answer.column });
      const next = addProjectRecord(sheet, answer.values);
      if (!next) throw new HttpError(409, 'FORM_SHEET_FULL', '工作表已达保存上限');
      await validateDocumentContent(tx, project.id, next);
      const formatting = rebaseDocumentFormat(row.body, next, row.formatting);
      const saved = (
        await tx.query(
          'UPDATE documents SET body=$2,formatting=$3,version=version+1,updated_at=clock_timestamp() WHERE id=$1 RETURNING *',
          [row.id, next, formatting],
        )
      ).rows[0]!;
      await tx.query(
        'INSERT INTO document_versions(document_id,version,title,body,author_id,formatting) VALUES($1,$2,$3,$4,$5,$6)',
        [row.id, saved.version, saved.title, next, user.id, formatting],
      );
      await tx.query(
        'INSERT INTO sheet_form_responses(document_id,form_id,actor_id,request_id,request_hash,document_version) VALUES($1,$2,$3,$4,$5,$6)',
        [row.id, form.id, user.id, body.requestId, fingerprint, saved.version],
      );
      await emit(tx, project.space_id, project.id, 'document.updated', row.id);
      return { document: documentDto(saved), acceptedVersion: saved.version, replayed: false };
    });
  });
}
