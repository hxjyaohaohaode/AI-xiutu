import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { collaborationFixture } from './collaboration-fixture.js';

test(
  'PowerPoint embedded images deduplicate concurrent imports within the authorized project',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const f = await collaborationFixture(process.env.TEST_DATABASE_URL!);
    try {
      const bytes = await sharp({
        create: { width: 72, height: 48, channels: 3, background: '#307d80' },
      })
        .png()
        .toBuffer();
      async function upload(actor: keyof typeof f.actors, project: string) {
        const boundary = 'test-' + randomUUID();
        const payload = Buffer.concat([
          Buffer.from(
            '--' +
              boundary +
              '\r\nContent-Disposition: form-data; name="file"; filename="picture.png"\r\nContent-Type: image/png\r\n\r\n',
          ),
          bytes,
          Buffer.from('\r\n--' + boundary + '--\r\n'),
        ]);
        return f.app.inject({
          method: 'POST',
          url: '/v1/projects/' + project + '/assets?source=office-import',
          headers: {
            origin: f.origin,
            cookie: f.actors[actor].cookie,
            'content-type': 'multipart/form-data; boundary=' + boundary,
          },
          payload,
        });
      }
      const raced = await Promise.all([
        upload('editor', f.projectId),
        upload('owner', f.projectId),
      ]);
      const [a, b] = await Promise.all(
        raced.map(async (result, i) => {
          if (result.statusCode !== 503) return result;
          assert.equal(result.json().error.code, 'MEDIA_BUSY');
          return upload(i === 0 ? 'editor' : 'owner', f.projectId);
        }),
      );
      assert.ok(a && b);
      assert.equal(a.statusCode, 201, a.body);
      assert.equal(b.statusCode, 201, b.body);
      assert.equal(a.json().asset.id, b.json().asset.id);
      const other = await upload('owner', f.privateProjectId);
      assert.equal(other.statusCode, 201);
      assert.notEqual(other.json().asset.id, a.json().asset.id);
      assert.equal((await upload('outsider', f.projectId)).statusCode, 404);
      assert.equal((await upload('viewer', f.projectId)).statusCode, 403);
      assert.equal(
        (await f.call('GET', '/v1/assets/' + other.json().asset.id + '/file', undefined, 'editor'))
          .statusCode,
        404,
      );
    } finally {
      await f.close();
    }
  },
);
