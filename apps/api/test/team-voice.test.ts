import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket, { WebSocketServer } from 'ws';
import { adjustUnits, transaction } from '@ai-xiutu/db';
import { TEAM_VOICE_PROTOCOL, type TeamVoiceEvent } from '@ai-xiutu/contracts';
import { assistantModelConfigSchema } from '@ai-xiutu/assistant';
import { collaborationFixture } from './collaboration-fixture.js';
import { TeamVoiceMixer } from '../src/assistant/team-voice-mix.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
async function waitFor<T>(read: () => T, accept: (value: T) => unknown) {
  const deadline = Date.now() + 7000;
  do {
    const value = read();
    if (accept(value)) return value;
    await delay(25);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for team audio state');
}
function stream(ws: WebSocket) {
  const messages: TeamVoiceEvent[] = [],
    frames: Buffer[] = [];
  ws.on('message', (data, binary) => {
    if (binary) frames.push(Buffer.from(data as Buffer));
    else messages.push(JSON.parse(String(data)));
  });
  ws.on('error', () => {});
  return {
    ws,
    messages,
    frames,
    send(event: object) {
      ws.send(JSON.stringify(event));
    },
    async wait<T extends TeamVoiceEvent['type']>(
      type: T,
      accepts: (event: Extract<TeamVoiceEvent, { type: T }>) => boolean = () => true,
    ) {
      type Event = Extract<TeamVoiceEvent, { type: T }>;
      const event = await waitFor(
        () =>
          messages.findLast((item): item is Event => item.type === type && accepts(item as Event)),
        (item) => item !== undefined,
      );
      return event!;
    },
    frame(id: number, pcm: Buffer) {
      return waitFor(
        () => frames.find((bytes) => bytes.readUInt16LE(0) === id && bytes.subarray(2).equals(pcm)),
        Boolean,
      );
    },
  };
}

function tone(sample: number, frames = 1) {
  const pcm = Buffer.alloc(frames * 960);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(sample, i);
  return pcm;
}

test(
  'selected-member calls run without an artwork, enforce invitations and carry only consenting speech to the shared AI',
  { skip: !databaseUrl },
  async () => {
    const upstream = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise<void>((r) => upstream.once('listening', r));
    const addr = upstream.address();
    assert.ok(addr && typeof addr !== 'string');
    const input: any[] = [];
    const agents: WebSocket[] = [];
    upstream.on('connection', (ws) => {
      agents.push(ws);
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        input.push(msg);
        if (msg.type === 'session.start')
          ws.send(
            JSON.stringify({ type: 'session.started', session: { id: 'private-room-fixture' } }),
          );
        if (msg.type === 'session.close')
          ws.send(JSON.stringify({ type: 'session.closed', usage: { seconds: 2 } }));
      });
    });
    const model = 'call-local-' + randomUUID();
    const f = await collaborationFixture(databaseUrl!, {
      assistant: {
        env: {
          NODE_ENV: 'test',
          AI_ASSISTANT_ENABLED: 'true',
          AI_VOICE_ENABLED: 'true',
          OPENAI_API_KEY: 'local-fixture-only',
        },
        connectVoice: () => new WebSocket('ws://127.0.0.1:' + addr.port),
        textModerator: {
          configured: true,
          async check(text) {
            return { decision: 'passed', inputHash: hash(text), requestId: 'local' };
          },
        },
        imageModerator: {
          configured: true,
          async check(bytes) {
            return { decision: 'passed', inputHash: hash(bytes), requestId: 'local' };
          },
        },
        fetcher: async () => {
          throw new Error('Unexpected delegated model request');
        },
      },
    });
    const sockets: WebSocket[] = [];
    try {
      for (const [key, op] of [
        [model, 'assistant-turn'],
        ['gpt-live-1', 'realtime-voice'],
      ])
        await f.db.query(
          'INSERT INTO assistant_model_configs(id,config) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET config=EXCLUDED.config',
          [
            key,
            JSON.stringify(
              assistantModelConfigSchema.parse({
                enabled: true,
                provider: 'openai',
                operations: [op],
                unitCost: 5,
                maxSeconds: 30,
                maxDelegations: 1,
              }),
            ),
          ],
        );
      await transaction(f.db, (tx) =>
        adjustUnits(tx, {
          spaceId: f.teamId,
          actorId: f.actors.operator.id,
          units: 30,
          reason: 'direct call test',
          idempotencyKey: randomUUID(),
          requestHash: randomUUID(),
        }),
      );
      const create = '/v1/spaces/' + f.teamId + '/calls',
        body = {
          memberIds: [f.actors.editor.id],
          linkedProjectId: f.projectId,
          idempotencyKey: randomUUID(),
        };
      assert.equal(
        (
          await f.call('POST', create, {
            ...body,
            linkedProjectId: f.privateProjectId,
            idempotencyKey: randomUUID(),
          })
        ).statusCode,
        404,
      );
      const first = await f.call('POST', create, body);
      assert.equal(first.statusCode, 201, first.body);
      const call = first.json().id,
        base = '/v1/team-calls/' + call,
        voice = base + '/voice';
      assert.equal((await f.call('POST', create, body)).json().id, call);
      assert.equal(
        (await f.call('GET', '/v1/me/team-calls', undefined, 'editor')).json().calls[0]
          .linkedProjectId,
        f.projectId,
      );
      assert.equal(
        (await f.call('POST', create, { ...body, linkedProjectId: undefined })).statusCode,
        409,
      );
      assert.equal(
        (await f.call('POST', create, { ...body, memberIds: [f.actors.viewer.id] })).statusCode,
        409,
      );
      assert.equal(
        (
          await f.call('POST', create, {
            memberIds: [f.actors.outsider.id],
            idempotencyKey: randomUUID(),
          })
        ).statusCode,
        400,
      );
      for (const who of ['viewer', 'outsider', 'operator'] as const) {
        assert.deepEqual(
          (await f.call('GET', '/v1/me/team-calls', undefined, who)).json().calls,
          [],
        );
        assert.equal((await f.call('POST', voice + '/join', {}, who)).statusCode, 404);
      }
      assert.equal((await f.call('POST', voice + '/join', {}, 'editor')).statusCode, 404);
      assert.equal(
        (await f.call('GET', '/v1/me/team-calls', undefined, 'editor')).json().calls[0].myState,
        'pending',
      );
      assert.equal(
        (await f.call('POST', base + '/respond', { state: 'accepted' }, 'editor')).statusCode,
        200,
      );
      assert.equal(
        (await f.call('POST', base + '/members', { memberIds: [f.actors.viewer.id] }, 'editor'))
          .statusCode,
        403,
      );
      assert.equal(
        (await f.call('POST', base + '/members', { memberIds: [f.actors.viewer.id] })).statusCode,
        200,
      );
      assert.equal(
        (await f.call('POST', base + '/respond', { state: 'accepted' }, 'viewer')).statusCode,
        200,
      );
      const ledger = (await f.db.query('SELECT project_id FROM team_calls WHERE id=$1', [call]))
        .rows[0]!.project_id;
      assert.ok(
        !(await f.call('GET', '/v1/projects?spaceId=' + f.teamId))
          .json()
          .projects.some((p: any) => p.id === ledger),
      );
      assert.equal((await f.call('DELETE', '/v1/projects/' + ledger)).statusCode, 404);
      const url = (await f.app.listen({ port: 0, host: '127.0.0.1' })).replace(/^http/, 'ws');
      const oldTicket = (await f.call('POST', voice + '/join', {}, 'viewer')).json();
      assert.equal(
        (await f.call('DELETE', base + '/members/' + f.actors.viewer.id)).statusCode,
        200,
      );
      assert.equal(
        (await f.call('POST', base + '/members', { memberIds: [f.actors.viewer.id] })).statusCode,
        200,
      );
      assert.equal(
        (await f.call('POST', base + '/respond', { state: 'accepted' }, 'viewer')).statusCode,
        200,
      );
      const stale = new WebSocket(url + oldTicket.path, [TEAM_VOICE_PROTOCOL, oldTicket.ticket], {
        origin: f.origin,
        headers: { cookie: f.actors.viewer.cookie },
      });
      sockets.push(stale);
      await new Promise<void>((resolve, reject) => {
        stale.once('error', () => resolve());
        stale.once('open', () => reject(new Error('Replaced invitation admitted an old ticket')));
      });
      async function join(actor: 'owner' | 'editor' | 'viewer') {
        const ticket = await f.call('POST', voice + '/join', {}, actor);
        assert.equal(ticket.statusCode, 200, ticket.body);
        const data = ticket.json();
        assert.equal(data.path, voice + '/stream');
        const ws = new WebSocket(url + data.path, [TEAM_VOICE_PROTOCOL, data.ticket], {
          origin: f.origin,
          headers: { cookie: f.actors[actor].cookie },
        });
        sockets.push(ws);
        const client = stream(ws);
        const welcome = await client.wait('joined');
        return { ...client, id: welcome.speakerId };
      }
      const host = await join('owner'),
        other = await join('editor'),
        listener = await join('viewer');
      host.send({ type: 'mute', muted: false });
      other.send({ type: 'mute', muted: false });
      await listener.wait('roster', (r) => r.members.filter((m) => !m.muted).length === 2);
      host.ws.send(tone(2270));
      await listener.frame(host.id, tone(2270));
      await other.frame(host.id, tone(2270));
      assert.equal(agents.length, 0);
      const ask = {
        idempotencyKey: randomUUID(),
        modelId: 'gpt-live-1',
        backendModelId: model,
        voice: 'marin',
        confirmed: true,
      };
      const invitation = await f.call('POST', voice + '/agent', ask);
      assert.equal(invitation.statusCode, 200, invitation.body);
      const roster = await host.wait('roster', (r) => r.agent.state === 'active');
      assert.equal(roster.agent.state, 'active');
      host.send({ type: 'ai-listen', invitationId: roster.agent.invitationId, enabled: true });
      await host.wait('roster', (r) =>
        r.members.some((m) => m.speakerId === host.id && m.listeningToAi),
      );
      host.ws.send(tone(3301));
      other.ws.send(tone(3302));
      await waitFor(() => input.some((x) => x.audio === tone(3301).toString('base64')), Boolean);
      assert.ok(!input.some((x) => x.audio === tone(3302).toString('base64')));
      agents[0]!.send(
        JSON.stringify({ type: 'session.output_audio.delta', delta: tone(880).toString('base64') }),
      );
      await Promise.all([
        host.frame(0, tone(880)),
        other.frame(0, tone(880)),
        listener.frame(0, tone(880)),
      ]);
      const paid = (
        await f.db.query(
          'SELECT config,scope,context FROM voice_sessions WHERE idempotency_key=$1',
          [ask.idempotencyKey],
        )
      ).rows[0]!;
      assert.equal(paid.config.teamCallId, call);
      assert.equal(paid.config.teamArtworkId, undefined);
      assert.deepEqual(paid.scope.spaceIds, []);
      assert.equal(paid.scope.usePersonalMemory, false);
      assert.equal((await f.call('PUT', voice + '/agent/context')).statusCode, 400);
      assert.equal((await f.call('DELETE', voice + '/agent')).statusCode, 200);
      await host.wait('roster', (r) => r.agent.state === 'off' && r.agent.lastOutcome === 'closed');
      assert.equal(
        (await f.call('GET', '/v1/me/voice-receipts/' + ask.idempotencyKey)).json().teamCallId,
        call,
      );
      assert.equal(
        (await f.call('DELETE', base + '/members/' + f.actors.editor.id)).statusCode,
        200,
      );
      await waitFor(
        () => other.ws.readyState,
        (x) => x === WebSocket.CLOSED,
      );
      assert.equal((await f.call('POST', voice + '/join', {}, 'editor')).statusCode, 404);
      assert.equal((await f.call('DELETE', base, undefined, 'viewer')).statusCode, 403);
      assert.equal((await f.call('DELETE', base)).statusCode, 200);
      await waitFor(
        () => host.ws.readyState,
        (x) => x === WebSocket.CLOSED,
      );
      await waitFor(
        () => listener.ws.readyState,
        (x) => x === WebSocket.CLOSED,
      );
      assert.equal(
        (await f.call('GET', '/v1/me/team-calls?history=true')).json().calls[0].status,
        'ended',
      );
      const follow = (
        await f.call('POST', create, {
          memberIds: [f.actors.viewer.id],
          idempotencyKey: randomUUID(),
        })
      ).json().id;
      assert.equal(
        (
          await f.call(
            'POST',
            '/v1/team-calls/' + follow + '/respond',
            { state: 'declined' },
            'viewer',
          )
        ).statusCode,
        200,
      );
      assert.equal(
        (await f.call('POST', '/v1/team-calls/' + follow + '/voice/join', {}, 'viewer')).statusCode,
        404,
      );
    } finally {
      for (const s of sockets) s.terminate();
      for (const s of agents) s.terminate();
      await f.db.query('DELETE FROM assistant_model_configs WHERE id=$1', [model]);
      await f.close();
      await new Promise<void>((r) => upstream.close(() => r()));
    }
  },
);

test('room mix preserves solo PCM, adds overlapping speakers and bounds unplayed frames', () => {
  const mix = new TeamVoiceMixer(() => 0);
  const allowed = new Set([1, 2]);
  const solo = tone(-17281);
  mix.push(1, solo);
  assert.deepEqual(mix.take(allowed), solo);
  mix.push(1, tone(8900));
  mix.push(2, tone(-4400));
  assert.deepEqual(mix.take(allowed), tone(4500));
  mix.push(1, tone(30000));
  mix.push(2, tone(30000));
  assert.deepEqual(mix.take(allowed), tone(32767));
  mix.push(1, tone(-30000));
  mix.push(2, tone(-30000));
  assert.deepEqual(mix.take(allowed), tone(-32768));
  mix.push(1, tone(300, 8));
  mix.push(1, tone(400, 3));
  for (let i = 0; i < 5; i++) assert.deepEqual(mix.take(allowed), tone(300));
  for (let i = 0; i < 3; i++) assert.deepEqual(mix.take(allowed), tone(400));
  assert.equal(mix.take(allowed), undefined);
  mix.push(1, tone(900, 2));
  mix.drop(1);
  mix.push(2, tone(800, 2));
  assert.equal(mix.take(new Set([1])), undefined);
  assert.equal(mix.take(allowed), undefined);
  mix.push(1, tone(700).subarray(0, 96));
  assert.deepEqual(
    mix.take(allowed),
    Buffer.concat([tone(700).subarray(0, 96), Buffer.alloc(864)]),
  );
});

test('team PCM ring expires stale speech after stalls, keeps newly received samples and never retains revoked tracks', () => {
  let now = 0;
  const mix = new TeamVoiceMixer(() => now),
    allowed = new Set([1, 2]);
  mix.push(1, tone(100, 4));
  now = 161;
  assert.equal(mix.take(allowed), undefined);
  mix.push(1, tone(200, 8));
  now += 20;
  mix.push(1, tone(300, 4));
  for (let i = 0; i < 4; i++) assert.deepEqual(mix.take(allowed), tone(200));
  now += 145;
  assert.deepEqual(mix.take(allowed), tone(300));
  assert.deepEqual(mix.take(allowed), tone(300));
  mix.push(2, tone(800));
  assert.deepEqual(mix.take(new Set([1])), tone(300));
  mix.clear();
  assert.equal(mix.take(allowed), undefined);
  assert.throws(() => mix.push(1, Buffer.alloc(3)), /complete samples/);
});

test(
  'team voice routes only authorized peer and opted-in AI audio and closes under revocation',
  { skip: !databaseUrl },
  async () => {
    const vendor = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise<void>((ready) => vendor.once('listening', ready));
    const address = vendor.address();
    if (!address || typeof address === 'string') throw new Error('Fixture address');
    const vendorEvents: any[] = [],
      sockets: WebSocket[] = [];
    vendor.on('connection', (socket) => {
      sockets.push(socket);
      socket.on('message', (bytes) => {
        const event = JSON.parse(String(bytes));
        vendorEvents.push(event);
        if (event.type === 'session.start')
          socket.send(
            JSON.stringify({ type: 'session.started', session: { id: 'team-local-live' } }),
          );
        if (event.type === 'session.close')
          socket.send(JSON.stringify({ type: 'session.closed', usage: { seconds: 4 } }));
      });
    });
    const model = 'team-local-' + randomUUID();
    let modelRequests = 0;
    const f = await collaborationFixture(databaseUrl!, {
      assistant: {
        env: {
          NODE_ENV: 'test',
          AI_ASSISTANT_ENABLED: 'true',
          AI_VOICE_ENABLED: 'true',
          OPENAI_API_KEY: 'team-voice-test-only',
        },
        connectVoice() {
          return new WebSocket('ws://127.0.0.1:' + address.port);
        },
        textModerator: {
          configured: true,
          async check(text) {
            return { decision: 'passed', inputHash: hash(text), requestId: 'team-test' };
          },
        },
        imageModerator: {
          configured: true,
          async check(bytes) {
            return { decision: 'passed', inputHash: hash(bytes), requestId: 'team-test' };
          },
        },
        fetcher: async () => {
          modelRequests++;
          return Response.json(
            {
              status: 'completed',
              output: [
                {
                  type: 'message',
                  role: 'assistant',
                  content: [{ type: 'output_text', text: '先看现有画面，再决定曝光。' }],
                },
              ],
              usage: { input_tokens: 50, output_tokens: 20 },
            },
            { headers: { 'x-request-id': 'team-test-responses' } },
          );
        },
      },
    });
    const connected: WebSocket[] = [];
    try {
      for (const [id, operation] of [
        [model, 'assistant-turn'],
        ['gpt-live-1', 'realtime-voice'],
      ])
        await f.db.query(
          'INSERT INTO assistant_model_configs(id,config) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET config=EXCLUDED.config',
          [
            id,
            JSON.stringify(
              assistantModelConfigSchema.parse({
                enabled: true,
                provider: 'openai',
                operations: [operation],
                unitCost: 5,
                maxSeconds: 30,
                maxDelegations: 2,
              }),
            ),
          ],
        );
      await transaction(f.db, (tx) =>
        adjustUnits(tx, {
          spaceId: f.teamId,
          actorId: f.actors.operator.id,
          units: 50,
          reason: 'team voice fixture',
          idempotencyKey: randomUUID(),
          requestHash: randomUUID(),
        }),
      );
      const path = '/v1/artworks/' + f.artwork.artwork.id + '/team-voice';
      const url = (await f.app.listen({ port: 0, host: '127.0.0.1' })).replace(/^http/, 'ws');
      const open = (
        actor: 'owner' | 'editor' | 'viewer',
        ticket: string,
        streamPath: string,
        origin = f.origin,
      ) => {
        const ws = new WebSocket(url + streamPath, [TEAM_VOICE_PROTOCOL, ticket], {
          origin,
          headers: { cookie: f.actors[actor].cookie },
        });
        connected.push(ws);
        return stream(ws);
      };
      assert.equal((await f.call('POST', path + '/join', {}, 'outsider')).statusCode, 404);
      const joined = async (actor: 'owner' | 'editor' | 'viewer') => {
        const r = await f.call('POST', path + '/join', {}, actor);
        assert.equal(r.statusCode, 200, r.body);
        const data = r.json();
        const socket = open(actor, data.ticket, data.path);
        const initial = await socket.wait('joined');
        return { ...socket, speakerId: initial.speakerId, canInvite: initial.canInvite, data };
      };
      const owner = await joined('owner');
      const editor = await joined('editor');
      const viewer = await joined('viewer');
      assert.equal(viewer.canInvite, false);
      await owner.wait('roster', (event) => event.members.length === 3);
      const replay = open('owner', owner.data.ticket, owner.data.path);
      await waitFor(
        () => replay.ws.readyState,
        (state) => state === WebSocket.CLOSED,
      );
      const pcm = Buffer.alloc(960, 37);
      editor.ws.send(pcm);
      await delay(80);
      assert.equal(owner.frames.length, 0, 'rooms join listening-only');
      editor.send({ type: 'mute', muted: false });
      await owner.wait('roster', (event) =>
        event.members.some((item: any) => item.speakerId === editor.speakerId && !item.muted),
      );
      editor.ws.send(pcm);
      await owner.frame(editor.speakerId, pcm);
      await viewer.frame(editor.speakerId, pcm);
      assert.equal(editor.frames.length, 0, 'the sender never hears its own PCM relay');
      assert.equal(sockets.length, 0, 'peer-only voice does not contact OpenAI');

      const invite = {
        confirmed: true,
        idempotencyKey: randomUUID(),
        modelId: 'gpt-live-1',
        backendModelId: model,
        voice: 'marin',
      };
      assert.equal((await f.call('POST', path + '/agent', invite, 'viewer')).statusCode, 403);
      const started = await f.call('POST', path + '/agent', invite);
      assert.equal(started.statusCode, 200, started.body);
      const active = await viewer.wait('roster', (event) => event.agent.state === 'active');
      assert.equal(active.agent.state, 'active');
      const invitationId = active.agent.invitationId;
      assert.equal(
        (
          await f.call(
            'POST',
            path + '/agent',
            { ...invite, idempotencyKey: randomUUID() },
            'editor',
          )
        ).statusCode,
        409,
      );
      const marker = pcm.toString('base64');
      editor.ws.send(pcm);
      await delay(120);
      assert.ok(
        !vendorEvents.some((event) => event.audio === marker),
        'audio reaches AI only with per-member consent',
      );
      editor.send({ type: 'ai-listen', invitationId: randomUUID(), enabled: true });
      editor.ws.send(pcm);
      await delay(120);
      assert.ok(
        !vendorEvents.some((event) => event.audio === marker),
        'another invitation cannot authorize audio',
      );
      editor.send({ type: 'ai-listen', invitationId, enabled: true });
      owner.send({ type: 'mute', muted: false });
      owner.send({ type: 'ai-listen', invitationId, enabled: true });
      await owner.wait(
        'roster',
        (event) => event.members.filter((peer) => peer.listeningToAi && !peer.muted).length === 2,
      );
      editor.ws.send(pcm);
      await waitFor(() => vendorEvents.some((event) => event.audio === marker), Boolean);
      const editorTone = tone(-1900, 6),
        ownerTone = tone(7600, 6);
      editor.ws.send(editorTone);
      owner.ws.send(ownerTone);
      await viewer.frame(editor.speakerId, editorTone);
      await viewer.frame(owner.speakerId, ownerTone);
      await waitFor(
        () => vendorEvents.some((event) => event.audio === tone(5700).toString('base64')),
        Boolean,
      );
      editor.send({ type: 'ai-listen', invitationId, enabled: false });
      const withdrawn = tone(9178);
      editor.ws.send(withdrawn);
      await owner.frame(editor.speakerId, withdrawn);
      await delay(150);
      assert.ok(!vendorEvents.some((event) => event.audio === withdrawn.toString('base64')));
      const response = Buffer.alloc(1920, 54);
      sockets[0]!.send(
        JSON.stringify({ type: 'session.output_audio.delta', delta: response.toString('base64') }),
      );
      await owner.frame(0, response);
      await editor.frame(0, response);
      await viewer.frame(0, response);
      sockets[0]!.send(
        JSON.stringify({ type: 'session.input_transcript.delta', delta: '查看当前作品曝光' }),
      );
      sockets[0]!.send(
        JSON.stringify({
          type: 'session.delegation.created',
          delegation: { id: 'team-delegation', target: 'client' },
        }),
      );
      await viewer.wait(
        'ai-transcript',
        (event) => event.role === 'user' && event.text === '查看当前作品曝光',
      );
      await viewer.wait('ai-result', (event) => event.text.includes('先看现有画面'));
      assert.equal(modelRequests, 1);
      assert.equal((await f.call('PUT', path + '/agent/context', {}, 'editor')).statusCode, 403);
      const newer = await f.call('POST', '/v1/artworks/' + f.artwork.artwork.id + '/revisions', {
        expectedVersion: f.artwork.artwork.headVersion,
        recipe: { ...f.recipe, adjustments: { ...f.recipe.adjustments, exposure: 0.5 } },
        label: 'Team edit during voice',
      });
      assert.equal(newer.statusCode, 201, newer.body);
      await viewer.wait(
        'roster',
        (event) => event.agent.state === 'active' && event.agent.contextReady === false,
      );
      const blocked = tone(9201);
      owner.ws.send(blocked);
      await viewer.frame(owner.speakerId, blocked);
      await delay(140);
      assert.ok(!vendorEvents.some((event) => event.audio === blocked.toString('base64')));
      assert.equal((await f.call('PUT', path + '/agent/context')).statusCode, 200);
      await viewer.wait('ai-context', (event) => event.imageShared === false);
      editor.send({ type: 'ai-listen', invitationId, enabled: true });
      await owner.wait(
        'roster',
        (event) =>
          event.agent.state === 'active' &&
          event.agent.contextReady &&
          event.members.filter((peer) => peer.listeningToAi && !peer.muted).length === 2,
      );
      await f.db.query('DELETE FROM memberships WHERE space_id=$1 AND user_id=$2', [
        f.teamId,
        f.actors.editor.id,
      ]);
      await waitFor(
        () => editor.ws.readyState,
        (state) => state === WebSocket.CLOSED,
      );
      await owner.wait(
        'roster',
        (event) =>
          event.members.length === 2 &&
          event.agent.state === 'active' &&
          event.members.every((peer) => peer.speakerId !== editor.speakerId),
      );
      assert.equal((await f.call('DELETE', path + '/agent', undefined, 'viewer')).statusCode, 403);
      assert.equal((await f.call('DELETE', path + '/agent')).statusCode, 200);
      await viewer.wait(
        'roster',
        (event) => event.agent.state === 'off' && event.agent.lastOutcome === 'closed',
      );
      const billing = (
        await f.db.query(
          'SELECT v.actor_id,v.state,v.usage,h.space_id,h.state AS hold_state FROM voice_sessions v JOIN quota_holds h ON h.id=v.hold_id WHERE v.project_id=$1',
          [f.projectId],
        )
      ).rows[0]!;
      assert.equal(billing.actor_id, f.actors.owner.id);
      assert.equal(billing.space_id, f.teamId);
      assert.equal(billing.hold_state, 'settled');
      assert.equal(billing.usage.voiceChannel, 'team');
      const peerPcm = Buffer.alloc(960, 67);
      owner.ws.send(peerPcm);
      await viewer.frame(owner.speakerId, peerPcm);
      assert.equal(sockets.length, 1);
    } finally {
      for (const ws of connected) ws.terminate();
      try {
        await f.db.query('DELETE FROM assistant_model_configs WHERE id=$1', [model]);
      } finally {
        await f.close();
      }
      for (const ws of vendor.clients) ws.terminate();
      await new Promise<void>((resolve) => vendor.close(() => resolve()));
    }
  },
);

test(
  'a delayed membership check recovers the latest missed roster only for authorized observers',
  { skip: !databaseUrl },
  async () => {
    const f = await collaborationFixture(databaseUrl!);
    const sockets: WebSocket[] = [];
    const lock = await f.db.connect();
    try {
      const url = (await f.app.listen({ port: 0, host: '127.0.0.1' })).replace(/^http/, 'ws');
      const path = '/v1/artworks/' + f.artwork.artwork.id + '/team-voice/join';
      const join = async (actor: 'owner' | 'editor' | 'viewer') => {
        const r = await f.call('POST', path, {}, actor);
        assert.equal(r.statusCode, 200, r.body);
        const { path: endpoint, ticket } = r.json();
        const ws = new WebSocket(url + endpoint, [TEAM_VOICE_PROTOCOL, ticket], {
          origin: f.origin,
          headers: { cookie: f.actors[actor].cookie },
        });
        sockets.push(ws);
        const client = stream(ws);
        const { speakerId } = await client.wait('joined');
        return { ...client, speakerId };
      };
      const owner = await join('owner'),
        editor = await join('editor'),
        viewer = await join('viewer');
      const count = (client: ReturnType<typeof stream>) =>
        client.messages.filter((e) => e.type === 'roster').length;
      await editor.wait('roster', (e) => e.members.length === 3);
      await viewer.wait('roster', (e) => e.members.length === 3);

      async function holdRechecks(peers: number) {
        await lock.query('BEGIN');
        // A genuine delayed SQL recheck. The room stays connected while the old leases expire.
        await lock.query('LOCK TABLE sessions IN ACCESS EXCLUSIVE MODE');
        const deadline = Date.now() + 7000;
        for (;;) {
          const waiting = await lock.query(
            "SELECT count(*)::int AS n FROM pg_locks WHERE relation='sessions'::regclass AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND mode='AccessShareLock' AND NOT granted",
          );
          if (waiting.rows[0].n >= peers) break;
          assert.ok(
            Date.now() < deadline,
            'membership checks did not reach the locked session table',
          );
          await delay(25);
        }
        await delay(2600); // server requires authorization no older than 2500 ms
      }
      const closePeer = async (client: ReturnType<typeof stream>) => {
        const closed = new Promise<void>((resolve) => client.ws.once('close', () => resolve()));
        client.ws.close(1000);
        await closed;
      };
      const first = count(editor);
      await holdRechecks(3);
      await closePeer(owner);
      assert.equal(count(editor), first);
      await lock.query('COMMIT');
      const ownerLeft = (event: Extract<TeamVoiceEvent, { type: 'roster' }>) =>
        event.members.length === 2 &&
        event.members.every((member) => member.speakerId !== owner.speakerId);
      const remaining = await editor.wait('roster', ownerLeft);
      assert.deepEqual(
        remaining.members.map((p) => p.speakerId).sort(),
        [editor.speakerId, viewer.speakerId].sort(),
      );
      await viewer.wait('roster', ownerLeft);
      await delay(1200);
      assert.equal(
        count(editor),
        first + 1,
        'a subsequent ordinary refresh must not duplicate the snapshot',
      );

      const beforeRevocation = count(viewer);
      await holdRechecks(2);
      await closePeer(editor);
      await lock.query('DELETE FROM memberships WHERE space_id=$1 AND user_id=$2', [
        f.teamId,
        f.actors.viewer.id,
      ]);
      await lock.query('COMMIT');
      await waitFor(
        () => viewer.ws.readyState,
        (state) => state === WebSocket.CLOSED,
      );
      assert.equal(
        count(viewer),
        beforeRevocation,
        'a revoked observer cannot receive a missed snapshot',
      );
    } finally {
      await lock.query('ROLLBACK').catch(() => {});
      lock.release();
      for (const socket of sockets) socket.terminate();
      await f.close();
    }
  },
);
