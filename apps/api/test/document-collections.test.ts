import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writePresentation } from '@ai-xiutu/contracts';
import { collaborationFixture } from './collaboration-fixture.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

test(
  'private drafts are unique and collection references enforce both projects on every read',
  { skip: !databaseUrl },
  async () => {
    const f = await collaborationFixture(databaseUrl!);
    try {
      const drafts = await Promise.all(
        Array.from({ length: 3 }, () => f.call('PUT', '/v1/me/draft-project', {})),
      );
      drafts.forEach((r) => assert.equal(r.statusCode, 200, r.body));
      const home = drafts[0]!.json().project.id;
      assert.ok(drafts.every((r) => r.json().project.id === home));
      assert.notEqual((await f.call('PUT', '/v1/me/creative-project', {})).json().project.id, home);
      const grant = await f.call('POST', '/v1/projects/' + home + '/grants', {
        targetPhone: '+8619900000000',
        mode: 'reference',
        expiresInDays: 7,
      });
      assert.equal(grant.statusCode, 403, grant.body);
      assert.equal(grant.json().error.code, 'PRIVATE_DRAFT_HOME');
      const doc = (
        await f.call('POST', '/v1/projects/' + home + '/documents', {
          title: 'Private source',
          body: 'First version',
        })
      ).json().document;
      const path = '/v1/projects/' + f.projectId + '/document-collections';
      for (let i = 0; i < 2; i++)
        assert.equal((await f.call('PUT', path + '/' + doc.id, {})).statusCode, 204);
      assert.equal((await f.call('GET', path)).json().documents[0].projectId, home);
      for (const actor of ['viewer', 'editor'] as const) {
        assert.deepEqual((await f.call('GET', path + '?limit=1', undefined, actor)).json(), {
          documents: [],
          next: null,
        });
        assert.equal(
          (await f.call('GET', '/v1/documents/' + doc.id + '/versions/1', undefined, actor))
            .statusCode,
          404,
        );
      }
      assert.equal((await f.call('GET', path, undefined, 'outsider')).statusCode, 404);
      assert.equal(
        (await f.call('DELETE', path + '/' + doc.id, undefined, 'viewer')).statusCode,
        403,
      );
      assert.equal((await f.call('DELETE', path + '/' + doc.id)).statusCode, 204);
      assert.deepEqual((await f.call('GET', path)).json().documents, []);
      assert.equal(
        (await f.call('GET', '/v1/documents/' + doc.id + '/versions/1')).json().document.body,
        'First version',
      );
    } finally {
      await f.close();
    }
  },
);

test(
  'public presentations exclude hidden slides, private notes and hidden-only image downloads',
  { skip: !databaseUrl },
  async () => {
    const f = await collaborationFixture(databaseUrl!);
    try {
      const body = writePresentation({
        version: 1,
        slides: [
          {
            id: randomUUID(),
            name: 'Visible',
            background: '#ffffff',
            notes: 'Private notes',
            elements: [],
          },
          {
            id: randomUUID(),
            name: 'Hidden material',
            background: '#ffffff',
            hidden: true,
            elements: [
              {
                id: randomUUID(),
                kind: 'image',
                assetId: f.assetId,
                alt: 'hidden asset',
                x: 0,
                y: 0,
                width: 140,
                height: 100,
                rotation: 0,
              },
            ],
          },
        ],
      });
      assert.ok(body);
      const response = await f.call('POST', '/v1/projects/' + f.projectId + '/documents', {
        title: 'Deck',
        body,
      });
      assert.equal(response.statusCode, 201, response.body);
      const doc = response.json().document;
      const policy = (await f.call('GET', '/v1/spaces/' + f.teamId + '/sharing-policy')).json()
        .policy;
      await f.call('PUT', '/v1/spaces/' + f.teamId + '/sharing-policy', {
        ...policy,
        allowDocumentLinks: true,
      });
      const made = await f.call('POST', '/v1/documents/' + doc.id + '/share-links', {
        expiresInDays: 7,
        allowDownload: true,
      });
      assert.equal(made.statusCode, 201, made.body);
      const publicUrl = '/v1/shared/documents/' + made.json().token;
      const shared = await f.app.inject({ method: 'GET', url: publicUrl });
      assert.equal(shared.statusCode, 200, shared.body);
      assert.ok(shared.json().document.body.includes('Visible'));
      assert.doesNotMatch(
        shared.json().document.body,
        /Private notes|Hidden material|hidden asset/,
      );
      assert.equal(
        (await f.app.inject({ method: 'GET', url: publicUrl + '/assets/' + f.assetId })).statusCode,
        404,
      );
      assert.equal(
        (await f.call('GET', '/v1/documents/' + doc.id + '/versions/1')).json().document.body,
        body,
      );
    } finally {
      await f.close();
    }
  },
);
