import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import {
  readOfficeBlock,
  readPresentation,
  writeOfficeBlock,
  writePresentation,
} from '@ai-xiutu/contracts';
import { collaborationFixture } from './collaboration-fixture.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const insert = (position: number, text: string) => ({
  stepType: 'replace',
  from: position,
  to: position,
  slice: { content: [{ type: 'text', text }] },
});

test(
  'live document applies authorized steps exactly once and returns the full version trail',
  { skip: !databaseUrl },
  async (t) => {
    const f = await collaborationFixture(databaseUrl!);
    t.after(() => f.close());
    const created = await f.call('POST', '/v1/projects/' + f.projectId + '/documents', {
      title: 'Office',
      body: 'abc',
    });
    assert.equal(created.statusCode, 201, created.body);
    const id = created.json().document.id,
      route = '/v1/documents/' + id + '/live';
    const first = {
      epoch: 1,
      version: 0,
      expectedVersion: 1,
      clientId: randomUUID(),
      mutationId: randomUUID(),
      steps: [insert(2, 'OWNER')],
    };
    const editor = {
      ...first,
      clientId: randomUUID(),
      mutationId: randomUUID(),
      steps: [insert(3, 'PEER')],
    };
    assert.equal((await f.call('GET', route, undefined, 'editor')).json().document.body, 'abc');
    const original = await f.call('POST', route, first);
    assert.equal(original.statusCode, 200, original.body);
    assert.deepEqual((await f.call('POST', route, first)).json(), original.json());
    assert.equal(
      (await f.call('POST', route, { ...first, steps: [insert(1, 'different')] })).statusCode,
      409,
    );
    const raced = await f.call('POST', route, editor, 'editor');
    assert.equal(raced.json().error.code, 'DOCUMENT_SYNC_REQUIRED');
    const delta = await f.call('GET', route + '?epoch=1&after=0', undefined, 'editor');
    assert.equal(delta.statusCode, 200, delta.body);
    assert.deepEqual(delta.json().steps, first.steps);
    assert.deepEqual(delta.json().clients, [f.actors.owner.id + '/' + first.clientId]);
    const rebased = { ...editor, version: 1, expectedVersion: 2, steps: [insert(8, 'PEER')] };
    assert.equal((await f.call('POST', route, rebased, 'editor')).statusCode, 200);
    const head = await f.call('GET', route);
    assert.equal(head.json().document.body, 'aOWNERbPEERc');
    assert.equal(head.json().document.version, 3);
    assert.equal(
      (await f.call('GET', '/v1/documents/' + id + '/versions/2')).json().document.body,
      'aOWNERbc',
    );
    for (const actor of ['outsider', 'viewer', 'operator'] as const) {
      const denied = await f.call('GET', route + '?epoch=1&after=0', undefined, actor);
      assert.ok([403, 404].includes(denied.statusCode));
      assert.doesNotMatch(denied.body, /OWNER|PEER/);
    }
    const invalid = {
      ...rebased,
      version: 2,
      expectedVersion: 3,
      mutationId: randomUUID(),
      steps: [
        {
          stepType: 'addMark',
          from: 1,
          to: 2,
          mark: { type: 'font', attrs: { value: 'x;url(...)' } },
        },
      ],
    };
    assert.equal((await f.call('POST', route, invalid, 'editor')).statusCode, 400);
    await f.call('PATCH', '/v1/documents/' + id, { expectedVersion: 3, body: 'Restored' });
    const reset = await f.call('GET', route + '?epoch=1&after=2');
    assert.equal(reset.json().kind, 'snapshot');
    assert.equal(reset.json().epoch, 4);
    assert.equal(reset.json().document.body, 'Restored');
    assert.equal((await f.call('POST', route, rebased, 'editor')).statusCode, 409);
    const reference = writeOfficeBlock({
      kind: 'reference',
      documentId: randomUUID(),
      version: 1,
      title: 'Foreign',
    });
    const foreign = await f.call('PATCH', '/v1/documents/' + id, {
      expectedVersion: 4,
      body: reference,
    });
    assert.equal(foreign.json().error.code, 'OFFICE_CHART_SOURCE_UNAVAILABLE');
    const slide = { id: randomUUID(), name: 'Findings', background: '#FFFFFF', elements: [] };
    const from = (documentId: string, version: number) =>
      writePresentation({ version: 1, source: { documentId, version }, slides: [slide] });
    const other = await f.call('POST', '/v1/projects/' + f.privateProjectId + '/documents', {
      title: 'Another project',
      body: 'Private',
    });
    assert.equal(other.statusCode, 201);
    for (const origin of [
      from(randomUUID(), 1),
      from(id, 999),
      from(other.json().document.id, 1),
    ]) {
      const result = await f.call('POST', '/v1/projects/' + f.projectId + '/documents', {
        title: 'Invalid origin',
        body: origin,
      });
      assert.equal(result.statusCode, 400);
    }
    const derived = await f.call('POST', '/v1/projects/' + f.projectId + '/documents', {
      title: 'Derived',
      body: from(id, 1),
    });
    assert.equal(derived.statusCode, 201);
  },
);

test(
  'an authorized project copy keeps its media and current source links and preserves historical chart values',
  { skip: !databaseUrl },
  async (t) => {
    const f = await collaborationFixture(databaseUrl!);
    t.after(() => f.close());
    const route = '/v1/projects/' + f.projectId;
    await f.db.query(
      "UPDATE spaces SET sharing_policy=jsonb_set(sharing_policy,'{allowCopy}','true') WHERE id=$1",
      [f.teamId],
    );
    const wave = Buffer.from(
      'UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==',
      'base64',
    );
    const originalAudio = (
      await f.db.query(
        "INSERT INTO office_audio(project_id,author_id,name,mime,sha256,bytes,contents) VALUES($1,$2,'scene.wav','audio/wav',$3,$4,$5) RETURNING id",
        [
          f.projectId,
          f.actors.owner.id,
          createHash('sha256').update(wave).digest('hex'),
          wave.length,
          wave,
        ],
      )
    ).rows[0]!.id;
    const sheet = (
      await f.call('POST', route + '/documents', { title: 'Attendance', body: 'First count' })
    ).json().document;
    const current = await f.call('PATCH', '/v1/documents/' + sheet.id, {
      expectedVersion: 1,
      body: 'Final count',
    });
    assert.equal(current.statusCode, 200);
    const chart = (version: number, value: string) =>
      writeOfficeBlock({
        kind: 'chart',
        chart: {
          title: 'Visits',
          kind: 'bar',
          headers: ['Day', 'Visitors'],
          rows: [['Sat', value]],
          source: { documentId: sheet.id, version },
        },
      });
    const body = [
      writeOfficeBlock({ kind: 'image', assetId: f.assetId, title: 'Scene' }),
      writeOfficeBlock({ kind: 'audio', id: originalAudio, title: 'Recording' }),
      chart(1, '18'),
      chart(2, '21'),
    ].join('\n');
    const brief = (await f.call('POST', route + '/documents', { title: 'Brief', body })).json()
      .document;
    const deck = await f.call('POST', route + '/documents', {
      title: 'Deck',
      body: writePresentation({
        version: 1,
        source: { documentId: brief.id, version: 1 },
        slides: [{ id: randomUUID(), name: 'Summary', background: '#FFFFFF', elements: [] }],
      }),
    });
    assert.equal(deck.statusCode, 201);
    const copy = await f.call('POST', route + '/copy', { idempotencyKey: randomUUID() });
    assert.equal(copy.statusCode, 201, copy.body);
    const group = await f.db.query<{ id: string; title: string; body: string }>(
      'SELECT id,title,body FROM documents WHERE project_id=$1',
      [copy.json().project.id],
    );
    const docs = new Map(group.rows.map((doc) => [doc.title, doc]));
    const newBrief = docs.get('Brief')!;
    const [image, audio, archived, live] = newBrief.body.split('\n').map(readOfficeBlock);
    assert.ok(image?.kind === 'image' && image.assetId !== f.assetId);
    assert.ok(audio?.kind === 'audio' && audio.id !== originalAudio);
    const copiedAudio = await f.call('GET', '/v1/office-audio/' + audio.id);
    assert.deepEqual(copiedAudio.rawPayload, wave);
    assert.equal(
      (await f.call('GET', '/v1/office-audio/' + audio.id, undefined, 'viewer')).statusCode,
      404,
    );
    assert.ok(archived?.kind === 'chart' && live?.kind === 'chart');
    assert.equal(archived.chart.source, undefined);
    assert.deepEqual(archived.chart.rows, [['Sat', '18']]);
    assert.deepEqual(live.chart.source, { documentId: docs.get('Attendance')!.id, version: 1 });
    assert.deepEqual(readPresentation(docs.get('Deck')!.body)?.source, {
      documentId: newBrief.id,
      version: 1,
    });
    const resaved = await f.call('PATCH', '/v1/documents/' + newBrief.id, {
      expectedVersion: 1,
      body: newBrief.body + '\nReviewed',
    });
    assert.equal(resaved.statusCode, 200, resaved.body);
  },
);
