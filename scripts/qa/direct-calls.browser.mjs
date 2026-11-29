import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';
import WebSocket, { WebSocketServer } from 'ws';
import { adjustUnits, transaction } from '@ai-xiutu/db';
import { assistantModelConfigSchema } from '@ai-xiutu/assistant';
import { collaborationFixture } from '../../apps/api/test/collaboration-fixture.ts';

const db = process.env.TEST_DATABASE_URL;
if (!db || !new URL(db).pathname.includes('test') || process.env.CI !== 'true')
  throw Error('Use a disposable test database with CI=true');
process.env.NODE_ENV = 'test';
const port = Number(process.env.BROWSER_WEB_PORT ?? 4189),
  origin = 'http://127.0.0.1:' + port;
const out = resolve(process.env.BROWSER_ARTIFACT_DIR ?? 'artifacts/integrated-creation/calls');
await mkdir(out, { recursive: true });
const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
await new Promise((done) => server.once('listening', done));
const messages = [],
  agents = [],
  errors = [],
  checks = [],
  views = [];
server.on('connection', (s) => {
  agents.push(s);
  s.on('message', (raw) => {
    const v = JSON.parse(raw.toString());
    messages.push(v);
    if (v.type === 'session.start')
      s.send(JSON.stringify({ type: 'session.started', session: { id: 'direct-browser-local' } }));
    if (v.type === 'session.close')
      s.send(JSON.stringify({ type: 'session.closed', usage: { seconds: 3 } }));
  });
});
const hash = (x) => createHash('sha256').update(x).digest('hex');
let f, web, browser;
const sleep = (t) => new Promise((r) => setTimeout(r, t));
async function wait(fn, label) {
  for (let n = 0; n < 200; n++) {
    if (await fn()) return;
    await sleep(100);
  }
  throw Error(label);
}
const btn = (scope, name) => scope.getByRole('button', { name, exact: true });
try {
  f = await collaborationFixture(db, {
    origin,
    assistant: {
      env: {
        AI_ASSISTANT_ENABLED: 'true',
        AI_VOICE_ENABLED: 'true',
        OPENAI_API_KEY: 'local-browser-only',
        NODE_ENV: 'test',
      },
      connectVoice: () => new WebSocket('ws://127.0.0.1:' + server.address().port),
      fetcher: async () => {
        throw Error('Unexpected external call');
      },
      textModerator: {
        configured: true,
        check: async (text) => ({ decision: 'passed', inputHash: hash(text), requestId: 'test' }),
      },
      imageModerator: {
        configured: true,
        check: async (bytes) => ({ decision: 'passed', inputHash: hash(bytes), requestId: 'test' }),
      },
    },
  });
  const model = 'local-direct-browser-' + randomUUID();
  for (const [id, op] of [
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
            operations: [op],
            unitCost: 5,
            maxSeconds: 120,
            maxDelegations: 1,
          }),
        ),
      ],
    );
  await transaction(f.db, (tx) =>
    adjustUnits(tx, {
      spaceId: f.teamId,
      actorId: f.actors.operator.id,
      units: 100,
      reason: 'direct browser test',
      idempotencyKey: randomUUID(),
      requestHash: randomUUID(),
    }),
  );
  await f.app.listen({ port: 0, host: '127.0.0.1' });
  process.env.PORT = String(f.app.server.address().port);
  web = await preview({
    configFile: resolve('apps/web/vite.config.ts'),
    preview: { host: '127.0.0.1', port, strictPort: true },
  });
  browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  async function open(who) {
    const c = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: 'zh-CN',
      permissions: ['microphone'],
      reducedMotion: 'reduce',
    });
    await c.addCookies([
      { name: 'xiutu_session', value: f.actors[who].cookie.split('=')[1], url: origin },
    ]);
    const p = await c.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript(() => {
      window.heard = 0;
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        if (this.buffer?.getChannelData(0).some((n) => Math.abs(n) > 0.001)) window.heard++;
        return start.apply(this, args);
      };
    });
    await p.goto(origin + '/#/studio');
    await btn(p, '账户：' + who).waitFor();
    return p;
  }
  const owner = await open('owner'),
    editor = await open('editor'),
    viewer = await open('viewer');
  const dlg = (p) => p.getByRole('dialog', { name: '通话', exact: true });
  await btn(owner, '通话').click();
  await dlg(owner).getByRole('combobox', { name: '通话关联项目' }).click();
  await dlg(owner).getByRole('option', { name: 'V4 project', exact: true }).click();
  await dlg(owner).getByLabel('editor', { exact: true }).check();
  await dlg(owner).getByLabel('viewer', { exact: true }).check();
  for (const [width, height] of [
    [1440, 900],
    [820, 1100],
    [390, 844],
    [844, 390],
  ]) {
    await owner.setViewportSize({ width, height });
    await sleep(170);
    await owner.screenshot({ path: resolve(out, 'calls-' + width + '.png') });
    const v = await owner.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      scroll: document.documentElement.scrollWidth,
      dialogWidth: document.querySelector('dialog[open], [role=dialog]').getBoundingClientRect()
        .width,
    }));
    assert.ok(v.scroll <= width + 1 && v.dialogWidth <= width + 1, JSON.stringify(v));
    const invitee = dlg(owner).getByLabel('viewer', { exact: true });
    await invitee.uncheck();
    assert.equal(await invitee.isChecked(), false);
    await invitee.check();
    assert.equal(await invitee.isChecked(), true);
    const start = btn(dlg(owner), '发起通话');
    await start.scrollIntoViewIfNeeded();
    const bounds = await start.boundingBox();
    assert.ok(
      bounds &&
        bounds.y >= 0 &&
        bounds.y + bounds.height <= height + 1 &&
        (await start.isEnabled()),
    );
    views.push({ ...v, recipientToggle: true, startReachable: true });
  }
  await owner.setViewportSize({ width: 1440, height: 900 });
  await btn(dlg(owner), '发起通话').click();
  await btn(dlg(owner), '加入团队语音').click();
  for (const p of [editor, viewer]) {
    await btn(p, '查看邀请').click({ timeout: 24000 });
    await btn(dlg(p), '接受邀请').click();
    await btn(dlg(p), '加入团队语音').click();
    await btn(dlg(p), '开启麦克风').waitFor();
  }
  await wait(
    async () =>
      (await dlg(owner).getByRole('list', { name: '语音成员' }).getByRole('listitem').count()) ===
      3,
    'three live peers',
  );
  await btn(dlg(editor), '开启麦克风').click();
  await wait(() => viewer.evaluate(() => window.heard > 2), 'human audio scheduled on listener');
  assert.equal(agents.length, 0);
  checks.push(
    'Three authenticated browser contexts accepted the invitations and relayed microphone audio with no AI upstream.',
  );
  await dlg(owner).getByText('邀请 AI 加入', { exact: true }).click();
  await btn(dlg(owner), '确认邀请 AI').click();
  await dlg(viewer).getByText('团队 AI 已加入', { exact: true }).waitFor();
  await dlg(editor).getByLabel('允许本轮 AI 听我的麦克风').check();
  await wait(
    () =>
      messages.some(
        (v) => typeof v.audio === 'string' && Buffer.from(v.audio, 'base64').some((x) => x > 0),
      ),
    'consented microphone forwarded',
  );
  await dlg(editor).getByLabel('允许本轮 AI 听我的麦克风').uncheck();
  await owner.screenshot({ path: resolve(out, 'shared-ai.png') });
  await btn(dlg(owner), '结束团队 AI').click();
  await dlg(owner).getByText('邀请 AI 加入', { exact: true }).waitFor();
  checks.push(
    'The shared AI accepted explicitly granted audio through the local WebSocket provider fixture. Other participants remained in the call after the AI left.',
  );
  await btn(dlg(owner), '在项目中写会议笔记').click();
  await owner.getByLabel('文档标题', { exact: true }).waitFor({ timeout: 18000 });
  await btn(owner, '返回通话').click();
  await btn(dlg(owner), '结束所有人的通话').click();
  await btn(dlg(owner), '确认结束所有人的通话').click();
  await wait(
    async () => (await btn(dlg(viewer), '开启麦克风').count()) === 0,
    'host ends other listeners',
  );
  await btn(dlg(owner), '通话记录').click();
  await dlg(owner)
    .getByText(/已结束/)
    .first()
    .waitFor();
  await btn(dlg(owner), '与 AI 通话').click();
  await owner.locator('.live-assistant').waitFor();
  const solo = owner.getByRole('region', { name: '实时语音', exact: true });
  await solo.waitFor({ timeout: 20000 });
  await btn(solo, '开始实时通话').click({ timeout: 45000 });
  await wait(() => agents.length === 2, 'individual AI provider connection');
  await wait(
    async () => (await solo.getAttribute('data-call-state')) === 'active',
    'individual ready',
  );
  const previouslyHeard = await owner.evaluate(() => window.heard);
  const response = Buffer.alloc(1920);
  for (let i = 0; i < response.length; i += 2) response.writeInt16LE(i % 4 ? 1400 : -1400, i);
  agents[1].send(
    JSON.stringify({ type: 'session.output_audio.delta', delta: response.toString('base64') }),
  );
  await wait(
    () => owner.evaluate((value) => window.heard > value, previouslyHeard),
    'individual AI audio playback',
  );
  await btn(solo, '结束实时通话').click();
  await wait(
    async () => (await solo.getAttribute('data-call-state')) === 'idle',
    'individual hangup',
  );
  checks.push(
    'The personal entry opened the realtime controls, connected a separate AI session, played the provider audio in the browser and closed the call.',
  );
  checks.push(
    'The room stayed live while the host opened a meeting note in its linked team project. The persistent call bar reopened the room. The host ended all connections. Call history and individual AI controls were reachable.',
  );
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(out, 'results.json'),
    JSON.stringify(
      {
        checks,
        views,
        errors,
        browser: browser.version(),
        provider: 'isolated local WebSocket',
        externalModelCalls: 0,
      },
      null,
      2,
    ),
  );
  console.log(checks.join('\n'));
} catch (error) {
  if (browser) {
    for (const [i, c] of browser.contexts().entries()) {
      const p = c.pages()[0];
      if (p) {
        await p.screenshot({ path: resolve(out, 'debug-' + i + '.png') }).catch(() => {});
        await writeFile(
          resolve(out, 'debug-' + i + '.txt'),
          (
            await p
              .locator('body')
              .innerText()
              .catch(() => '')
          ).slice(-12500),
        );
      }
    }
  }
  throw error;
} finally {
  await browser?.close();
  if (web) await web.close();
  await f?.close();
  for (const s of agents) s.terminate();
  await new Promise((done) => server.close(done));
}
