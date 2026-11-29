import assert from 'node:assert/strict';
import test from 'node:test';
import { collaborationFixture } from './collaboration-fixture.js';

test(
  'document changes are ordered, replayable per-document cursors and enforce current history access',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const f = await collaborationFixture(process.env.TEST_DATABASE_URL!);
    try {
      const make = async (project: string) => {
        const response = await f.call('POST', '/v1/projects/' + project + '/documents', {
          title: 'Calendar',
          body: 'Private version one',
        });
        assert.equal(response.statusCode, 201);
        return response.json().document.id as string;
      };
      const id = await make(f.projectId),
        privateId = await make(f.privateProjectId);
      const base = '/v1/documents/' + id + '/changes';
      const first = await f.call('GET', base + '?limit=1', undefined, 'editor');
      assert.equal(first.statusCode, 200);
      const start = first.json();
      assert.deepEqual(
        start.events.map((row: any) => row.version),
        [1],
      );
      assert.equal(start.hasMore, false);
      assert.deepEqual(Object.keys(start.events[0]).sort(), [
        'createdAt',
        'eventId',
        'type',
        'version',
      ]);
      for (const version of [1, 2]) {
        const result = await f.call('PATCH', '/v1/documents/' + id, {
          expectedVersion: version,
          body: 'Private version ' + (version + 1),
        });
        assert.equal(result.statusCode, 200, result.body);
      }
      const after = base + '?limit=1&after=' + start.nextCursor;
      const next = (await f.call('GET', after, undefined, 'editor')).json();
      assert.deepEqual(
        next.events.map((row: any) => row.version),
        [2],
      );
      assert.equal(next.hasMore, true);
      assert.deepEqual((await f.call('GET', after, undefined, 'editor')).json(), next);
      const last = (
        await f.call('GET', base + '?after=' + next.nextCursor, undefined, 'editor')
      ).json();
      assert.deepEqual(
        last.events.map((row: any) => row.version),
        [3],
      );
      assert.equal(last.hasMore, false);
      const stop = (
        await f.call('GET', base + '?after=' + last.nextCursor, undefined, 'editor')
      ).json();
      assert.deepEqual(stop.events, []);
      assert.equal(stop.nextCursor, last.nextCursor);
      assert.equal((await f.call('GET', base + '?after=v1.' + privateId + '.1')).statusCode, 400);
      assert.equal(
        (await f.call('GET', '/v1/documents/' + privateId + '/changes', undefined, 'editor'))
          .statusCode,
        404,
      );
      assert.equal((await f.call('GET', base, undefined, 'viewer')).statusCode, 403);
      assert.equal((await f.call('GET', base, undefined, 'operator')).statusCode, 404);
      await f.db.query('DELETE FROM memberships WHERE user_id=$1 AND space_id=$2', [
        f.actors.editor.id,
        f.teamId,
      ]);
      assert.equal((await f.call('GET', after, undefined, 'editor')).statusCode, 404);
    } finally {
      await f.close();
    }
  },
);
