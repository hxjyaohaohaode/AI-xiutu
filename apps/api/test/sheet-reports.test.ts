import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  emptyProjectSheet,
  pasteProjectCells,
  readProjectSheet,
} from '@ai-xiutu/contracts/office-data';
import { collaborationFixture } from './collaboration-fixture.js';

const db = process.env.TEST_DATABASE_URL;
test(
  'aggregate reports use immutable source revisions, replay safely and share only aggregated fields',
  { skip: !db },
  async () => {
    const f = await collaborationFixture(db!);
    const table = (rows: string[][]) =>
      pasteProjectCells(
        readProjectSheet(emptyProjectSheet(['组', '数量', '内部备注']))!,
        1,
        0,
        rows.map((r) => r.join('\t')).join('\n'),
      )!;
    const rows = [
      ['甲', '10', '私密明细甲'],
      ['乙', '20', '私密明细乙'],
      ['乙', '40', '私密明细丙'],
    ];
    const definition = { row: '组', op: 'average', value: '数量' };
    try {
      const source = (
        await f.call('POST', '/v1/projects/' + f.projectId + '/documents', {
          title: '项目回执',
          body: table(rows),
        })
      ).json().document;
      const path = '/v1/documents/' + source.id + '/summary-reports';
      const intent = { requestId: randomUUID(), expectedVersion: 1, title: '公开周报', definition };
      assert.equal((await f.call('POST', path, intent, 'viewer')).statusCode, 403);
      assert.equal((await f.call('GET', path, undefined, 'outsider')).statusCode, 404);
      assert.equal(
        (await f.call('POST', path, { ...intent, definition: { ...definition, value: '已删除' } }))
          .statusCode,
        422,
      );
      const pair = await Promise.all([f.call('POST', path, intent), f.call('POST', path, intent)]);
      assert.deepEqual(pair.map((r) => r.statusCode).sort(), [200, 201]);
      const report = pair[0]!.json().document;
      assert.equal(report.id, pair[1]!.json().document.id);
      assert.match(report.body, /\| 乙 \| 30 \|/);
      assert.equal((await f.call('POST', path, { ...intent, title: '另一份' })).statusCode, 409);
      const docPath = '/v1/documents/' + report.id,
        refresh = docPath + '/refresh-summary';
      const policy = (await f.call('GET', '/v1/spaces/' + f.teamId + '/sharing-policy')).json()
        .policy;
      await f.call('PUT', '/v1/spaces/' + f.teamId + '/sharing-policy', {
        ...policy,
        allowDocumentLinks: true,
      });
      const made = (
        await f.call('POST', docPath + '/share-links', { expiresInDays: 7, allowDownload: false })
      ).json();
      const publicRead = () =>
        f.app.inject({ method: 'GET', url: '/v1/shared/documents/' + made.token });
      const shared = await publicRead();
      assert.equal(shared.statusCode, 200);
      assert.match(shared.json().document.body, /\| 乙 \| 30 \|/);
      for (const secret of [source.id, '内部备注', '私密明细', '项目回执', f.actors.owner.id])
        assert.ok(!shared.body.includes(secret));
      assert.equal((await f.app.inject({ method: 'GET', url: path })).statusCode, 401);
      const admission = (
        await f.call('GET', docPath + '/summary-reports', undefined, 'viewer')
      ).json().reports[0];
      assert.equal(admission.sourceId, source.id);
      const save = (id: string, expectedVersion: number, title: string, body: string) =>
        f.call('PATCH', '/v1/documents/' + id, { expectedVersion, title, body });
      assert.equal(
        (await save(report.id, 1, report.title, '策展手记\n\n' + report.body + '\n\n负责人附记'))
          .statusCode,
        200,
      );
      assert.equal(
        (await save(source.id, 1, source.title, table(rows.slice(0, 2)))).statusCode,
        200,
      );
      assert.equal(
        (await f.call('POST', refresh, { expectedVersion: 1, sourceVersion: 2 })).statusCode,
        409,
      );
      assert.equal(
        (await f.call('POST', refresh, { expectedVersion: 2, sourceVersion: 1 })).statusCode,
        409,
      );
      const updated = await f.call('POST', refresh, { expectedVersion: 2, sourceVersion: 2 });
      assert.equal(updated.statusCode, 200, updated.body);
      const fresh = updated.json().document;
      assert.equal(fresh.version, 3);
      assert.match(fresh.body, /^策展手记[\s\S]*\| 乙 \| 20 \|[\s\S]*负责人附记$/);
      assert.match((await publicRead()).json().document.body, /源表版本 V2/);
      assert.equal(
        (await f.call('POST', refresh, { expectedVersion: 3, sourceVersion: 2 })).json().changed,
        false,
      );
      assert.equal(
        (await save(report.id, 3, report.title, fresh.body.replace('源表版本', '我的说明')))
          .statusCode,
        200,
      );
      assert.equal((await save(source.id, 2, source.title, table(rows))).statusCode, 200);
      const clash = await f.call('POST', refresh, { expectedVersion: 4, sourceVersion: 3 });
      assert.equal(clash.json().error.code, 'SUMMARY_EDITED');
      const count = (
        await f.db.query('SELECT count(*)::int AS n FROM document_versions WHERE document_id=$1', [
          report.id,
        ])
      ).rows[0]!.n;
      assert.equal(count, 4);
      assert.equal(
        (await f.call('DELETE', docPath + '/share-links/' + made.link.id)).statusCode,
        200,
      );
      assert.equal((await publicRead()).statusCode, 404);
    } finally {
      await f.close();
    }
  },
);
