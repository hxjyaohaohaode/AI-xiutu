import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  defaultSheetView,
  emptyProjectSheet,
  readProjectSheet,
  setProjectSheetView,
  type SheetForm,
} from '@ai-xiutu/contracts/office-data';
import { collaborationFixture } from './collaboration-fixture.js';

const db = process.env.TEST_DATABASE_URL;
test(
  'team form validates conditional typed answers, version, capacity, replay and membership under lock',
  { skip: !db },
  async () => {
    const f = await collaborationFixture(db!);
    const form: SheetForm = {
      id: randomUUID(),
      collecting: true,
      once: true,
      capacity: 2,
      questions: [
        { column: 2, type: 'single', options: ['参加', '缺席'], required: true },
        {
          column: 0,
          type: 'text',
          required: true,
          min: 2,
          max: 24,
          condition: { column: 2, equals: '参加' },
        },
        {
          column: 1,
          type: 'number',
          required: false,
          min: 1,
          max: 12,
          condition: { column: 2, equals: '参加' },
        },
        { column: 3, type: 'date', required: false },
        { column: 4, type: 'multiple', required: false, options: ['甲', '乙'] },
      ],
    };
    const sheet = readProjectSheet(emptyProjectSheet(['姓名', '人数', '报名', '日期', '材料']))!;
    const body = (design: SheetForm) =>
      setProjectSheetView(sheet, { ...defaultSheetView, mode: 'form', form: design })!;
    async function create(design: SheetForm) {
      const res = await f.call('POST', '/v1/projects/' + f.projectId + '/documents', {
        title: '活动报名',
        body: body(design),
      });
      assert.equal(res.statusCode, 201);
      return res.json().document;
    }
    try {
      const doc = await create(form),
        path = '/v1/documents/' + doc.id + '/form-responses';
      const request = {
        formId: form.id,
        requestId: randomUUID(),
        expectedVersion: 1,
        answers: { 0: '=测试', 1: '8', 2: '参加', 3: '2028-02-29', 4: '甲\n乙' },
      };
      const submit = (
        patch: Record<string, unknown> = {},
        actor: 'owner' | 'editor' | 'viewer' | 'outsider' = 'viewer',
      ) => f.call('POST', path, { ...request, ...patch }, actor);
      assert.equal((await submit({}, 'outsider')).statusCode, 404);
      for (const answers of [
        { 2: '缺席', 0: '隐藏值' },
        { 2: '参加' },
        { 0: '甲', 2: '参加' },
        { 0: '甲乙', 1: '13', 2: '参加' },
        { 2: '缺席', 3: '2026-02-30' },
        { 2: '缺席', 4: '丙' },
        { 2: '缺席', 4: '甲\n甲' },
        { 2: '其他' },
      ]) {
        assert.equal((await submit({ answers })).statusCode, 400);
      }
      const pair = await Promise.all([submit(), submit()]);
      assert.deepEqual(
        pair.map((r) => r.statusCode),
        [200, 200],
      );
      assert.deepEqual(pair.map((r) => r.json().replayed).sort(), [false, true]);
      const accepted = pair[0]!.json().document;
      assert.equal(accepted.version, 2);
      const read = readProjectSheet(accepted.body)!;
      assert.deepEqual(read.table.rows[0], ['=测试', '8', '参加', '2028-02-29', '甲\n乙']);
      assert.equal(read.table.formulas?.A2, undefined);
      assert.equal((await submit({ answers: { 2: '缺席' } })).statusCode, 409);
      assert.equal(
        (await submit({ requestId: randomUUID(), expectedVersion: 2 })).json().error.code,
        'FORM_ALREADY_SUBMITTED',
      );
      assert.equal((await submit({ requestId: randomUUID() }, 'editor')).statusCode, 409);
      const last = await Promise.all(
        (['owner', 'editor'] as const).map((actor) =>
          submit({ requestId: randomUUID(), expectedVersion: 2, answers: { 2: '缺席' } }, actor),
        ),
      );
      assert.deepEqual(last.map((r) => r.statusCode).sort(), [200, 409]);
      assert.equal(last.find((r) => r.statusCode === 409)!.json().error.code, 'FORM_FULL');
      assert.equal(
        (
          await f.db.query(
            'SELECT count(*)::int AS n FROM document_versions WHERE document_id=$1',
            [doc.id],
          )
        ).rows[0]!.n,
        3,
      );
      assert.equal(
        (
          await f.call(
            'PATCH',
            '/v1/documents/' + doc.id,
            { expectedVersion: 3, title: '无权修改' },
            'viewer',
          )
        ).statusCode,
        403,
      );
      for (const design of [
        { ...form, collecting: false },
        { ...form, closesAt: '2020-01-01T00:00:00Z' },
      ]) {
        const closed = await create(design);
        assert.equal(
          (
            await f.call(
              'POST',
              '/v1/documents/' + closed.id + '/form-responses',
              request,
              'viewer',
            )
          ).json().error.code,
          'FORM_CLOSED',
        );
      }
      await f.db.query('DELETE FROM memberships WHERE space_id=$1 AND user_id=$2', [
        f.teamId,
        f.actors.viewer.id,
      ]);
      assert.equal((await submit()).statusCode, 404);
    } finally {
      await f.close();
    }
  },
);

test(
  'private filter views are per actor and use their own version without changing the worksheet',
  { skip: !db },
  async () => {
    const f = await collaborationFixture(db!);
    try {
      const { document: doc } = (
        await f.call('POST', '/v1/projects/' + f.projectId + '/documents', {
          title: '工作表',
          body: emptyProjectSheet(['活动', '小组']),
        })
      ).json();
      const path = '/v1/documents/' + doc.id + '/my-sheet-view',
        settings = { ...defaultSheetView, mode: 'records', query: '私有筛选' };
      assert.equal((await f.call('GET', path, undefined, 'viewer')).json().view, null);
      const first = await Promise.all(
        [1, 2].map(() => f.call('PUT', path, { expectedVersion: 0, settings }, 'viewer')),
      );
      assert.deepEqual(first.map((r) => r.statusCode).sort(), [200, 409]);
      assert.equal(
        (await f.call('GET', path, undefined, 'viewer')).json().view.settings.query,
        '私有筛选',
      );
      assert.equal((await f.call('GET', path, undefined, 'owner')).json().view, null);
      assert.equal(
        (
          await f.call(
            'PUT',
            path,
            { expectedVersion: 1, settings: { ...settings, form: {} } },
            'viewer',
          )
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await f.call(
            'PUT',
            path,
            { expectedVersion: 1, settings: { ...settings, sort: 9 } },
            'viewer',
          )
        ).statusCode,
        409,
      );
      const more = await f.call(
        'PUT',
        path,
        { expectedVersion: 1, settings: { ...settings, query: '新筛选' } },
        'viewer',
      );
      assert.equal(more.json().view.version, 2);
      assert.equal((await f.call('GET', path, undefined, 'outsider')).statusCode, 404);
      const original = (await f.call('GET', '/v1/projects/' + f.projectId + '/documents'))
        .json()
        .documents.find((v: { id: string }) => v.id === doc.id);
      assert.equal(original.body, doc.body);
      assert.equal(original.version, doc.version);
      await f.db.query('DELETE FROM memberships WHERE space_id=$1 AND user_id=$2', [
        f.teamId,
        f.actors.viewer.id,
      ]);
      assert.equal((await f.call('GET', path, undefined, 'viewer')).statusCode, 404);
    } finally {
      await f.close();
    }
  },
);
