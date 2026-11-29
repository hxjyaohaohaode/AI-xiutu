import { officeMenu } from './studio-navigation.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { writeOfficeBlock, writePresentation } from '@ai-xiutu/contracts';
import { collaborationFixture } from '../../apps/api/test/collaboration-fixture.ts';

const db = process.env.TEST_DATABASE_URL,
  port = Number(process.env.BROWSER_WEB_PORT ?? 4193);
if (process.env.CI !== 'true' || !db || !new URL(db).pathname.includes('test'))
  throw Error('Requires a disposable local test database');
process.env.NODE_ENV = 'test';
const origin = 'http://127.0.0.1:' + port,
  out = resolve(process.env.BROWSER_ARTIFACT_DIR ?? 'artifacts/catalog-verification/knowledge');
await mkdir(out, { recursive: true });
let fixture, browser, web;
try {
  fixture = await collaborationFixture(db, { origin });
  await fixture.app.listen({ host: '127.0.0.1', port: 0 });
  process.env.PORT = String(fixture.app.server.address().port);
  web = await preview({
    configFile: resolve('apps/web/vite.config.ts'),
    preview: { host: '127.0.0.1', port, strictPort: true },
  });
  async function create(title, body, formatting, project = fixture.projectId) {
    const res = await fixture.call('POST', '/v1/projects/' + project + '/documents', {
      title,
      body,
      ...(formatting ? { formatting } : {}),
    });
    assert.equal(res.statusCode, 201, res.body);
    return res.json().document;
  }
  const target = await create('陶艺工艺知识页', '## 配方\r\n公开给项目成员的实验记录');
  const source = { documentId: target.id, version: target.version };
  const link = {
    version: 1,
    paragraphs: [{ line: 0, runs: [{ from: 0, to: 2, link: 'doc:' + target.id }] }],
  };
  const ref = writeOfficeBlock({ kind: 'reference', ...source, title: target.title });
  const chart = {
    title: '温度曲线',
    kind: 'line',
    headers: ['时刻', '温度'],
    rows: [
      ['上午', '300'],
      ['中午', '800'],
    ],
    source,
  };
  const slide = { id: randomUUID(), name: '工艺', background: '#FFFFFF', elements: [] };
  await create('通过正文链接引用', '链接', link);
  await create('固定版本引用', ref + '\r\n' + ref);
  await create('引用数据图表', writeOfficeBlock({ kind: 'chart', chart }));
  await create('从知识页生成的演示', writePresentation({ version: 1, source, slides: [slide] }));
  await create(
    '演示中的图表',
    writePresentation({
      version: 1,
      slides: [
        {
          ...slide,
          elements: [
            {
              kind: 'chart',
              id: randomUUID(),
              x: 0,
              y: 0,
              width: 400,
              height: 300,
              rotation: 0,
              chart,
            },
          ],
        },
      ],
    }),
  );
  for (let i = 1; i <= 6; i++) await create('第 ' + i + ' 份引用手记', ref);
  await create('只出现标题的文档', '陶艺工艺知识页');
  const privateDoc = await create('另一私人项目的标题', '链接', link, fixture.privateProjectId);
  const denied = await fixture.call(
    'GET',
    '/v1/documents/' + privateDoc.id + '/versions/1',
    undefined,
    'viewer',
  );
  assert.equal(denied.statusCode, 404);
  browser = await chromium.launch();
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  await context.addCookies([
    { name: 'xiutu_session', value: fixture.actors.viewer.cookie.split('=')[1], url: origin },
  ]);
  const page = await context.newPage(),
    errors = [],
    screens = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin + '/#/studio?project=' + fixture.projectId + '&document=' + target.id);
  const nav = page.getByRole('navigation', { name: '反向链接' });
  await officeMenu(page,'来源与引用');
  await nav.getByText('11 份文档链接到这里').waitFor({ timeout: 25000 });
  const disclose = nav.locator('summary');
  await disclose.click();
  assert.equal(await nav.getByRole('button').count(), 11);
  for (const name of [
    '通过正文链接引用',
    '固定版本引用',
    '引用数据图表',
    '从知识页生成的演示',
    '演示中的图表',
  ])
    assert.equal(await nav.getByRole('button', { name, exact: true }).count(), 1);
  assert.equal(await nav.getByText('另一私人项目的标题').count(), 0);
  assert.equal(await nav.getByText('只出现标题的文档').count(), 0);
  for (const [width, height] of [
    [1440, 900],
    [820, 1100],
    [390, 844],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await nav.scrollIntoViewIfNeeded();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1);
    await page.screenshot({
      path: resolve(out, '知识页引用-' + width + '.png'),
      animations: 'disabled',
    });
    screens.push({ width, height, overflow });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const older = nav.locator('details button').last();
  const sourceTitle = await older.innerText();
  await older.click();
  const back = page.getByRole('button', { name: '返回 ' + target.title, exact: true });
  await back.waitFor();
  await back.click();
  await officeMenu(page,'来源与引用');
  await nav.getByText('11 份文档链接到这里').waitFor();
  await page.reload();
  await officeMenu(page,'来源与引用');
  await nav.getByText('11 份文档链接到这里').waitFor();
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(out, 'backlinks.json'),
    JSON.stringify(
      {
        sources: 11,
        unique: true,
        linkKinds: ['rich-text', 'reference', 'document-chart', 'deck-source', 'slide-chart'],
        viewerAccess: true,
        privateSourceDenied: denied.statusCode,
        expandedSourceOpened: sourceTitle,
        returned: true,
        reloaded: true,
        screens,
        errors,
      },
      null,
      2,
    ),
  );
  console.log(
    'Verified 11 authorized source documents across five link types, expanded navigation, return, reload and private scope.',
  );
} finally {
  await browser?.close();
  if (web) await new Promise((r) => web.httpServer.close(r));
  await fixture?.close();
}
