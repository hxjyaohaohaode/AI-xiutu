import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { collaborationFixture } from './collaboration-fixture.js';

const url = process.env.TEST_DATABASE_URL;
type Fixture = Awaited<ReturnType<typeof collaborationFixture>>;
type Actor = keyof Fixture['actors'];
async function withUsers(work: (f: Fixture) => Promise<void>) {
  const f = await collaborationFixture(url!);
  try {
    await work(f);
  } finally {
    await f.close();
  }
}
async function api(
  f: Fixture,
  method: string,
  path: string,
  body?: unknown,
  actor: Actor = 'owner',
  expected = 200,
) {
  const r = await f.call(method, '/v1' + path, body, actor);
  assert.equal(r.statusCode, expected, method + ' ' + path + ' ' + r.body.slice(0, 320));
  return r.json();
}
async function friends(f: Fixture, a: Actor, b: Actor) {
  const r = await api(
    f,
    'POST',
    '/social/requests',
    { kind: 'friend', target: f.actors[b].id, note: '一起创作' },
    a,
  );
  await api(f, 'POST', '/social/requests/' + r.id, { action: 'accept' }, b);
}
async function publish(
  f: Fixture,
  kind: string,
  audience: string,
  actor: Actor = 'owner',
  extra: Record<string, unknown> = {},
) {
  return api(
    f,
    'POST',
    '/social/posts',
    { key: randomUUID(), title: '协作样片', body: '已定稿的说明', kind, audience, ...extra },
    actor,
  );
}
test(
  'catalog F31/F32 · mutual requests, social graph privacy, selected moments and live revocation',
  { skip: !url },
  () =>
    withUsers(async (f) => {
      const teamChat = { kind: 'dm', target: f.actors.editor.id };
      await api(f, 'POST', '/social/rooms', teamChat, 'owner', 403);
      const preferences = {
        bio: '',
        skills: '',
        cooperation: '',
        discoverable: true,
        requestsOpen: false,
        bioScope: 'public',
        workScope: 'public',
        circlesScope: 'self',
        momentDays: 0,
      };
      const setTeamDirect = async (who: Actor, value: boolean) => {
        const profile = await api(f, 'GET', '/social/me', undefined, who);
        await api(
          f,
          'PUT',
          '/social/me',
          { ...preferences, teamDirect: value, expectedVersion: profile.version },
          who,
        );
      };
      await setTeamDirect('owner', true);
      await api(f, 'POST', '/social/rooms', teamChat, 'owner', 403);
      await setTeamDirect('editor', true);
      const existing = await api(f, 'POST', '/social/rooms', teamChat);
      await api(f, 'POST', '/social/rooms/' + existing.id + '/messages', {
        key: randomUUID(),
        body: '团队内私聊',
      });
      await setTeamDirect('editor', false);
      await api(
        f,
        'POST',
        '/social/rooms/' + existing.id + '/messages',
        { key: randomUUID(), body: '新消息' },
        'owner',
        403,
      );
      assert.equal(
        (await api(f, 'GET', '/social/rooms/' + existing.id + '/messages')).items.length,
        1,
      );
      const pair = await Promise.all([
        api(f, 'POST', '/social/requests', { target: f.actors.editor.id, kind: 'friend' }),
        api(f, 'POST', '/social/requests', { target: f.actors.owner.id, kind: 'friend' }, 'editor'),
      ]);
      assert.ok(pair.some((x) => x.state === 'accepted'));
      assert.equal((await api(f, 'GET', '/social/contacts')).items.length, 1);
      assert.equal(
        (await api(f, 'GET', '/social/contacts', undefined, 'operator')).requests.length,
        0,
      );
      await friends(f, 'owner', 'viewer');
      const p = await publish(f, 'moment', 'friends', 'owner', { excluded: [f.actors.viewer.id] });
      const path = '/social/posts/' + p.id;
      await api(f, 'GET', path, undefined, 'editor');
      await api(f, 'GET', path, undefined, 'viewer', 404);
      await api(f, 'GET', path, undefined, 'operator', 404);
      await api(f, 'PUT', '/social/contacts/' + f.actors.editor.id, {
        nickname: '剪辑',
        tags: ['搭档'],
        starred: true,
        chatOnly: true,
        hideMine: false,
        hideTheirs: false,
      });
      await api(f, 'GET', path, undefined, 'editor', 404);
      const publicWork = await publish(f, 'work', 'public');
      await api(
        f,
        'PUT',
        '/social/people/' + f.actors.owner.id + '/relation',
        { action: 'follow' },
        'outsider',
      );
      assert.ok(
        (await api(f, 'GET', '/social/posts?feed=following', undefined, 'outsider')).items.some(
          (v: any) => v.id === publicWork.id,
        ),
      );
      await api(f, 'PUT', '/social/people/' + f.actors.outsider.id + '/relation', {
        action: 'block',
      });
      await api(f, 'GET', '/social/posts/' + publicWork.id, undefined, 'outsider', 404);
      await api(f, 'PUT', '/social/people/' + f.actors.editor.id + '/relation', {
        action: 'unfriend',
      });
      await api(
        f,
        'POST',
        '/social/rooms',
        { kind: 'dm', target: f.actors.owner.id },
        'editor',
        403,
      );
    }),
);
test(
  'calendar history searches sender, attachments and message context within the current membership',
  { skip: !url },
  async () =>
    withUsers(async (f) => {
      const g = await api(f, 'POST', '/social/rooms', {
        kind: 'group',
        title: '编辑排期',
        members: [f.actors.editor.id],
      });
      const p = '/social/rooms/' + g.id,
        messages = p + '/messages';
      const post = (body: string, actor: Actor = 'owner', extra: Record<string, unknown> = {}) =>
        api(f, 'POST', messages, { key: randomUUID(), body, ...extra }, actor);
      const privateEntry = await post('入群前的记录');
      await api(f, 'POST', p + '/respond', { accept: true }, 'editor');
      const first = await post('校稿一');
      const parent = await post('排期二', 'editor');
      const last = await post('修订三', 'owner', { replyTo: parent.id });
      const outside = await post('次日提交');
      const times = [
        '2026-11-01T07:00:00Z',
        '2026-11-01T08:30:00Z',
        '2026-11-02T07:55:00Z',
        '2026-11-02T08:00:00Z',
      ];
      for (const [index, entry] of [first, parent, last, outside].entries())
        await f.db.query('UPDATE social_messages SET created_at=$2 WHERE id=$1', [
          entry.id,
          times[index],
        ]);
      const retrieve = async (query: string) =>
        (await api(f, 'GET', messages + '?' + query, undefined, 'editor')).items;
      const calendar = 'day=2026-11-01&timeZone=America%2FLos_Angeles';
      assert.deepEqual(
        (await retrieve(calendar + '&after=0&limit=2')).map((m: any) => m.id),
        [first.id, parent.id],
      );
      assert.deepEqual(
        (await retrieve(calendar + '&after=' + parent.seq)).map((m: any) => m.id),
        [last.id],
      );
      assert.deepEqual(
        (await retrieve(calendar + '&sender=' + f.actors.editor.id)).map((m: any) => m.id),
        [parent.id],
      );
      assert.deepEqual(
        (await retrieve('month=2026-11&after=0')).map((m: any) => m.id),
        [first.id, parent.id, last.id, outside.id],
      );
      assert.deepEqual(
        (await retrieve('around=' + parent.id + '&limit=3')).map((m: any) => m.id),
        [first.id, parent.id, last.id],
      );
      await api(f, 'GET', messages + '?around=' + privateEntry.id, undefined, 'editor', 404);
      await api(f, 'GET', messages + '?around=' + parent.id + '&q=x', undefined, 'editor', 400);
      await api(f, 'GET', messages + '?around=' + parent.id, undefined, 'operator', 404);
      await api(
        f,
        'GET',
        messages + '?day=2026-11-01&timeZone=Invalid%2FZone',
        undefined,
        'editor',
        400,
      );
      const bytes = Buffer.from('project notes');
      const file = await api(f, 'POST', '/social/uploads', {
        name: '工作说明.txt',
        size: bytes.length,
      });
      await api(f, 'PUT', '/social/uploads/' + file.id, {
        offset: 0,
        data: bytes.toString('base64'),
      });
      const attached = await post('', 'owner', { attachment: file.id });
      assert.deepEqual(
        (await retrieve('media=file&q=' + encodeURIComponent('说明'))).map((m: any) => m.id),
        [attached.id],
      );
      assert.equal((await retrieve('media=image')).length, 0);
      await api(
        f,
        'PATCH',
        messages + '/' + parent.id,
        { action: 'withdraw', expectedVersion: 1 },
        'editor',
      );
      await api(f, 'GET', messages + '?around=' + parent.id, undefined, 'editor', 404);
      const reply = (await retrieve('q=' + encodeURIComponent('修订三')))[0];
      assert.equal(reply.replyTo, null);
      assert.equal(reply.replied, true);
      await api(f, 'PUT', p + '/personal', { action: 'clear' }, 'editor');
      await api(f, 'GET', messages + '?around=' + last.id, undefined, 'editor', 404);
      assert.equal((await retrieve('media=file')).length, 0);
    }),
);
test(
  'catalog F33/F34 · history boundary, drafts, reply search, edit, clear, withdraw, attachments and removed members',
  { skip: !url },
  () =>
    withUsers(async (f) => {
      const g = await api(f, 'POST', '/social/rooms', {
        kind: 'group',
        title: '色彩讨论',
        members: [f.actors.editor.id],
      });
      const path = '/social/rooms/' + g.id;
      const link = await api(f, 'POST', path + '/links', {});
      const card = await api(
        f,
        'POST',
        '/social/invitation-preview',
        { token: link.token },
        'outsider',
      );
      assert.equal(card.title, '色彩讨论');
      assert.equal(card.inviter, 'owner');
      await api(f, 'GET', path, undefined, 'outsider', 404);
      await api(f, 'DELETE', path + '/links/' + link.id);
      await api(f, 'POST', '/social/invitation-preview', { token: link.token }, 'outsider', 404);
      await api(f, 'POST', '/social/join-link', { token: link.token }, 'outsider', 404);
      await api(f, 'POST', path + '/messages', { key: randomUUID(), body: '入群前保密内容' });
      await api(f, 'GET', path + '/messages', undefined, 'editor', 404);
      await api(f, 'POST', path + '/respond', { accept: true }, 'editor');
      assert.equal((await api(f, 'GET', path + '/messages', undefined, 'editor')).items.length, 0);
      const eligible = await api(f, 'GET', path + '/call-members', undefined, 'editor');
      assert.deepEqual(
        eligible.items.map((t: any) => t.members.map((m: any) => m.userId)),
        [[f.actors.owner.id]],
      );
      await api(f, 'GET', path + '/call-members', undefined, 'outsider', 404);
      const draft = { action: 'draft', text: '粗剪', expectedVersion: 1 };
      assert.equal((await api(f, 'PUT', path + '/personal', draft, 'editor')).version, 2);
      await api(f, 'PUT', path + '/personal', draft, 'editor', 409);
      assert.equal((await api(f, 'GET', path, undefined, 'editor')).draft, '粗剪');
      const payload = { key: randomUUID(), body: '讨论饱和度' };
      const [a, b] = await Promise.all([
        api(f, 'POST', path + '/messages', payload, 'editor'),
        api(f, 'POST', path + '/messages', payload, 'editor'),
      ]);
      assert.equal(a.id, b.id);
      await api(f, 'POST', path + '/messages', { ...payload, body: '错误复用' }, 'editor', 409);
      await api(
        f,
        'PATCH',
        path + '/messages/' + a.id,
        { action: 'edit', body: '讨论冷暖', expectedVersion: 1 },
        'editor',
      );
      const reply = await api(f, 'POST', path + '/messages', {
        key: randomUUID(),
        body: '回复',
        replyTo: a.id,
      });
      assert.equal((await api(f, 'GET', path + '/messages?thread=' + a.id)).items.length, 2);
      assert.equal(
        (await api(f, 'GET', path + '/messages?q=' + encodeURIComponent('冷暖'))).items[0].id,
        a.id,
      );
      const bytes = Buffer.from('checked attachment');
      const file = await api(f, 'POST', '/social/uploads', {
        name: 'notes.txt',
        size: bytes.length,
      });
      const chunk = { offset: 0, data: bytes.toString('base64') };
      await api(f, 'PUT', '/social/uploads/' + file.id, chunk);
      const attached = await api(f, 'POST', path + '/messages', {
        key: randomUUID(),
        attachment: file.id,
      });
      const fileUrl = '/v1' + path + '/messages/' + attached.id + '/file';
      assert.equal((await f.call('GET', fileUrl, undefined, 'editor')).body, bytes.toString());
      await api(f, 'PATCH', path + '/messages/' + attached.id, {
        action: 'withdraw',
        expectedVersion: 1,
      });
      assert.equal((await f.call('GET', fileUrl, undefined, 'editor')).statusCode, 404);
      await api(f, 'PUT', path + '/personal', { action: 'clear' }, 'editor');
      assert.equal((await api(f, 'GET', path + '/messages', undefined, 'editor')).items.length, 0);
      assert.ok(
        (await api(f, 'GET', path + '/messages')).items.some((m: any) => m.id === reply.id),
      );
      await api(f, 'POST', path + '/manage', { action: 'remove', target: f.actors.editor.id });
      await api(f, 'GET', path, undefined, 'editor', 404);
      await api(f, 'GET', path, undefined, 'operator', 404);
    }),
);
test(
  'catalog F35/F37/F38 · private circles, reactions, comment policies, selected report evidence and second reviewer',
  { skip: !url },
  () =>
    withUsers(async (f) => {
      const c = await api(f, 'POST', '/social/circles', {
        name: '摄影小组',
        description: '',
        rules: '本人作品',
        discoverable: false,
        joinPolicy: 'invite',
      });
      const cp = '/social/circles/' + c.id;
      await api(f, 'POST', cp + '/manage', {
        action: 'member',
        target: f.actors.editor.id,
        change: 'invite',
      });
      await api(f, 'POST', cp + '/manage', { action: 'join' }, 'editor');
      const p = await publish(f, 'topic', 'circle', 'owner', { circle: c.id });
      const pp = '/social/posts/' + p.id;
      await api(f, 'GET', pp, undefined, 'operator', 404);
      await api(f, 'PUT', pp + '/reactions', { kind: 'like', enabled: true }, 'editor');
      await api(f, 'PUT', pp + '/reactions', { kind: 'like', enabled: true }, 'editor');
      assert.equal((await api(f, 'GET', pp, undefined, 'editor')).likes, 1);
      const comment = await api(
        f,
        'POST',
        pp + '/comments',
        { key: randomUUID(), body: '讨论构图' },
        'editor',
      );
      await api(f, 'POST', pp + '/comments', {
        key: randomUUID(),
        body: '试试留白',
        parent: comment.id,
      });
      await api(f, 'POST', cp + '/manage', {
        action: 'curate',
        post: p.id,
        pin: true,
        feature: true,
        reason: '构图讨论',
      });
      const subject = { kind: 'comment', context: p.id, target: comment.id };
      const evidence = await api(f, 'POST', '/social/report-preview', subject);
      assert.equal(evidence.excerpt, '讨论构图');
      await api(
        f,
        'POST',
        '/social/reports',
        {
          ...subject,
          category: 'other',
          reason: '请核实这条留言',
          includeContent: true,
          evidenceHash: '0'.repeat(64),
        },
        'owner',
        409,
      );
      const report = await api(f, 'POST', '/social/reports', {
        kind: 'comment',
        context: p.id,
        target: comment.id,
        category: 'other',
        reason: '请核实这条留言',
        includeContent: true,
        evidenceHash: evidence.evidenceHash,
      });
      const queue = (await api(f, 'GET', '/ops/community-cases', undefined, 'operator')).items.find(
        (x: any) => x.id === report.id,
      );
      assert.deepEqual(queue.evidence, [{ kind: 'comment', excerpt: '讨论构图' }]);
      await api(
        f,
        'PUT',
        '/ops/community-cases/' + report.id,
        { decision: 'uphold', reason: '已核实内容' },
        'operator',
      );
      await api(
        f,
        'POST',
        '/social/reports/' + report.id + '/appeal',
        { reason: '请独立复核' },
        'editor',
      );
      await api(
        f,
        'PUT',
        '/ops/community-cases/' + report.id,
        { decision: 'reverse', reason: '重新核实' },
        'operator',
        409,
      );
      await f.db.query('INSERT INTO operator_users(user_id) VALUES($1)', [f.actors.viewer.id]);
      await api(
        f,
        'PUT',
        '/ops/community-cases/' + report.id,
        { decision: 'reverse', reason: '独立复核更正' },
        'viewer',
      );
      assert.equal(
        (await api(f, 'GET', pp)).replies.find((r: any) => r.id === comment.id).hidden,
        false,
      );
      await api(f, 'DELETE', pp, { expectedVersion: 2 });
      await api(f, 'GET', pp, undefined, 'editor', 404);
    }),
);
test(
  'catalog F36/F39 · last vacancy, bilateral consent, one-file grant, revision conflict, crew exit and withdrawn delivery',
  { skip: !url },
  () =>
    withUsers(async (f) => {
      const crew = await api(f, 'POST', '/social/crews', {
        title: '联合创作',
        summary: '剪一支样片',
        roles: [{ title: '剪辑', terms: '交付时间线', seats: 1 }],
      });
      const cp = '/social/crews/' + crew.id,
        r = (await api(f, 'GET', cp)).roles[0];
      const join = async (who: Actor) =>
        api(
          f,
          'POST',
          cp + '/applications',
          { role: r.id, expectedVersion: 1, statement: '有剪辑经验' },
          who,
        );
      const a = await join('editor'),
        b = await join('outsider');
      await api(f, 'POST', cp + '/applications/' + a.id, { action: 'offer' });
      await api(f, 'POST', cp + '/applications/' + b.id, { action: 'offer' });
      await api(f, 'POST', cp + '/applications/' + a.id, { action: 'accept' }, 'viewer', 404);
      const res = await Promise.all([
        f.call('POST', '/v1' + cp + '/applications/' + a.id, { action: 'accept' }, 'editor'),
        f.call('POST', '/v1' + cp + '/applications/' + b.id, { action: 'accept' }, 'outsider'),
      ]);
      assert.deepEqual(res.map((x) => x.statusCode).sort(), [200, 409]);
      const winner: Actor = res[0].statusCode === 200 ? 'editor' : 'outsider';
      const accepted = winner === 'editor' ? a : b;
      await api(f, 'POST', cp + '/applications/' + accepted.id, { action: 'accept' }, winner);
      await api(
        f,
        'POST',
        cp + '/applications',
        { role: r.id, expectedVersion: 1, statement: '我想报名' },
        'viewer',
        409,
      );
      const firstRoom = await api(f, 'PUT', cp + '/manage', { action: 'room' });
      await api(f, 'GET', '/social/rooms/' + firstRoom.id, undefined, winner, 404);
      const room = await api(f, 'PUT', cp + '/manage', { action: 'room' }, winner);
      await api(f, 'GET', '/social/rooms/' + room.id, undefined, winner);
      await api(f, 'GET', '/social/rooms/' + room.id, undefined, 'viewer', 404);
      const d = (
        await api(
          f,
          'POST',
          '/projects/' + f.privateProjectId + '/documents',
          { title: '单文件', body: '第一版' },
          'owner',
          201,
        )
      ).document;
      await api(f, 'GET', cp + '/files/' + d.id, undefined, winner, 404);
      await api(f, 'PUT', cp + '/grants', {
        target: f.actors[winner].id,
        document: d.id,
        permission: 'edit',
      });
      const edit = { title: '单文件', body: '队员修改', expectedVersion: 1 };
      await api(f, 'PATCH', cp + '/files/' + d.id, edit, winner);
      await api(f, 'PATCH', cp + '/files/' + d.id, edit, winner, 409);
      await api(f, 'GET', '/projects/' + f.privateProjectId + '/documents', undefined, winner, 404);
      const work = await publish(f, 'work', 'public', winner);
      await api(f, 'PUT', cp + '/manage', { action: 'outcome', post: work.id }, winner);
      await api(f, 'PUT', cp + '/manage', {
        action: 'approve-outcome',
        post: work.id,
        approved: true,
      });
      await api(
        f,
        'PUT',
        cp + '/manage',
        { action: 'credit', name: '剪辑作者', approved: true },
        winner,
      );
      assert.ok(
        (await api(f, 'GET', cp, undefined, 'viewer')).outcomes.some((v: any) => v.id === work.id),
      );
      await api(f, 'DELETE', '/social/posts/' + work.id, { expectedVersion: 1 }, winner);
      assert.equal((await api(f, 'GET', cp, undefined, 'viewer')).outcomes.length, 0);
      await api(f, 'PUT', cp + '/manage', { action: 'leave' }, winner);
      await api(f, 'GET', cp + '/files/' + d.id, undefined, winner, 404);
      await api(f, 'GET', '/social/rooms/' + room.id, undefined, winner, 404);
    }),
);

test(
  'catalog M29-009/011/012/013 · fixed discussion and individually consented, version-bound handoff',
  { skip: !url },
  () =>
    withUsers(async (f) => {
      const room = await api(f, 'PUT', '/projects/' + f.projectId + '/discussion', {});
      const rp = '/social/rooms/' + room.id;
      const joined = await api(f, 'PUT', '/projects/' + f.projectId + '/discussion', {}, 'editor');
      assert.equal(joined.id, room.id);
      await api(f, 'PUT', '/projects/' + f.projectId + '/discussion', {}, 'viewer');
      await api(f, 'POST', rp + '/messages', { key: randomUUID(), body: '旁听' }, 'viewer', 403);
      await api(f, 'PUT', '/projects/' + f.projectId + '/discussion', {}, 'operator', 404);
      const old = await api(
        f,
        'POST',
        rp + '/messages',
        { key: randomUUID(), body: '动作一' },
        'editor',
      );
      const own = await api(f, 'POST', rp + '/messages', { key: randomUUID(), body: '动作二' });
      const prepare = {
        project: f.privateProjectId,
        kind: 'note',
        title: '会后采用的材料',
        messages: [own.id, old.id],
      };
      const preview = await api(f, 'POST', rp + '/transfers', prepare);
      assert.deepEqual(
        preview.recipients.map((v: any) => v.id),
        [f.actors.owner.id],
      );
      const ask = await api(f, 'POST', rp + '/transfers', {
        ...prepare,
        signature: preview.signature,
      });
      await api(f, 'POST', rp + '/transfers/' + ask.id, { action: 'commit' }, 'owner', 409);
      await api(f, 'POST', rp + '/transfers/' + ask.id, { action: 'approve' }, 'editor');
      await api(
        f,
        'PATCH',
        rp + '/messages/' + old.id,
        { action: 'edit', body: '新表述', expectedVersion: 1 },
        'editor',
      );
      await api(f, 'POST', rp + '/transfers/' + ask.id, { action: 'commit' }, 'owner', 409);
      const next = await api(f, 'POST', rp + '/transfers', prepare),
        agreed = await api(f, 'POST', rp + '/transfers', { ...prepare, signature: next.signature });
      await api(f, 'POST', rp + '/transfers/' + agreed.id, { action: 'approve' }, 'editor');
      const saved = await api(f, 'POST', rp + '/transfers/' + agreed.id, { action: 'commit' }),
        again = await api(f, 'POST', rp + '/transfers/' + agreed.id, { action: 'commit' });
      assert.equal(saved.id, again.id);
      const doc = (
        await api(f, 'GET', '/projects/' + f.privateProjectId + '/documents')
      ).documents.find((x: any) => x.id === saved.id);
      assert.match(doc.body, /新表述/);
      assert.doesNotMatch(doc.body, /动作一/);
      const ref = await api(f, 'POST', rp + '/messages', {
        key: randomUUID(),
        reference: { kind: 'document', id: doc.id, version: 1, anchor: '第1段' },
      });
      const read = (who: Actor) =>
        api(f, 'GET', rp + '/messages', undefined, who).then(
          (v) => v.items.find((x: any) => x.id === ref.id).reference,
        );
      assert.equal((await read('owner')).available, true);
      assert.deepEqual(await read('editor'), { available: false });
      await f.db.query('DELETE FROM memberships WHERE space_id=$1 AND user_id=$2', [
        f.teamId,
        f.actors.editor.id,
      ]);
      await api(f, 'GET', rp + '/messages', undefined, 'editor', 404);
    }),
);
test(
  'catalog M30-016/023 · versioned portrait cover and immutable public publication after private source access changes',
  { skip: !url },
  () =>
    withUsers(async (f) => {
      const d = (
        await api(
          f,
          'POST',
          '/projects/' + f.privateProjectId + '/documents',
          { title: '第一版封面', body: '公开样片介绍' },
          'owner',
          201,
        )
      ).document;
      const query = '/social/publication-source?kind=document&id=' + d.id + '&version=1';
      const preview = await api(f, 'GET', query);
      assert.equal(preview.excerpt, '公开样片介绍');
      await api(f, 'PATCH', '/documents/' + d.id, {
        expectedVersion: 1,
        body: '下一版内部说明',
        title: '第二版',
      });
      assert.equal((await api(f, 'GET', query)).excerpt, '公开样片介绍');
      await api(f, 'GET', query, undefined, 'outsider', 404);
      const src = { kind: 'document', id: d.id, version: 1 };
      const p = await publish(f, 'work', 'public', 'owner', {
        source: src,
        title: preview.title,
        body: preview.excerpt,
      });
      const view = await api(f, 'GET', '/social/posts/' + p.id, undefined, 'outsider');
      assert.equal(view.body, '公开样片介绍');
      assert.deepEqual(view.source, { available: false });
      const me = await api(f, 'GET', '/social/me');
      const memberProfile = '/social/posts?feed=profile&author=' + f.actors.owner.id;
      assert.equal(
        (await api(f, 'GET', memberProfile, undefined, 'outsider')).items.some(
          (entry: any) => entry.id === p.id,
        ),
        false,
      );
      await api(f, 'PUT', '/social/me/featured', { posts: [p.id], expectedVersion: me.version });
      assert.deepEqual((await api(f, 'GET', '/social/me/featured')).posts, [p.id]);
      await api(
        f,
        'PUT',
        '/social/me/featured',
        { posts: [], expectedVersion: me.version },
        'owner',
        409,
      );
      assert.ok(
        (await api(f, 'GET', memberProfile, undefined, 'outsider')).items.some(
          (entry: any) => entry.id === p.id,
        ),
      );
      await api(f, 'PUT', '/social/me/featured', { posts: [], expectedVersion: me.version + 1 });
      assert.equal(
        (await api(f, 'GET', memberProfile, undefined, 'outsider')).items.some(
          (entry: any) => entry.id === p.id,
        ),
        false,
      );
      const sharp = (await import('sharp')).default;
      const img = await sharp({
        create: { width: 20, height: 10, channels: 3, background: '#348277' },
      })
        .png()
        .toBuffer();
      const file = await api(f, 'POST', '/social/uploads', {
        name: 'avatar.png',
        size: img.length,
      });
      await api(f, 'PUT', '/social/uploads/' + file.id, {
        offset: 0,
        data: img.toString('base64'),
      });
      const profile = await api(f, 'GET', '/social/me');
      await api(f, 'PUT', '/social/me/avatar', {
        expectedVersion: profile.version,
        image: file.id,
        crop: { left: 0.5, top: 0, size: 1 },
      });
      const avatar = await f.call(
        'GET',
        '/v1/social/people/' + f.actors.owner.id + '/avatar',
        undefined,
        'editor',
      );
      assert.equal(avatar.statusCode, 200);
      assert.equal((await sharp(avatar.rawPayload).metadata()).width, 256);
      await api(f, 'PUT', '/social/me/avatar', {
        expectedVersion: profile.version + 1,
        image: null,
      });
      assert.equal(
        (await f.call('GET', '/v1/social/people/' + f.actors.owner.id + '/avatar')).statusCode,
        404,
      );
    }),
);
