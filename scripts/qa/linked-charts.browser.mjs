import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { writeOfficeBlock, readOfficeBlock } from '@ai-xiutu/contracts';
import {
  emptyProjectSheet,
  readProjectSheet,
  pasteProjectCells,
} from '@ai-xiutu/contracts/office-data';
import { collaborationFixture } from '../../apps/api/test/collaboration-fixture.ts';
const db = process.env.TEST_DATABASE_URL,
  port = Number(process.env.BROWSER_WEB_PORT ?? 4187),
  origin = 'http://127.0.0.1:' + port;
if (process.env.CI !== 'true' || !db || !new URL(db).pathname.includes('test'))
  throw Error('Disposable local test database required');
process.env.NODE_ENV = 'test';
const out = resolve(process.env.BROWSER_ARTIFACT_DIR ?? 'artifacts/integrated-creation');
await mkdir(out, { recursive: true });
let f, browser, app;
try {
  f = await collaborationFixture(db, { origin });
  await f.app.listen({ host: '127.0.0.1', port: 0 });
  process.env.PORT = String(f.app.server.address().port);
  app = await preview({
    configFile: resolve('apps/web/vite.config.ts'),
    preview: { host: '127.0.0.1', port, strictPort: true },
  });
  const create = async (title, body) => {
    const r = await f.call('POST', '/v1/projects/' + f.projectId + '/documents', { title, body });
    assert.equal(r.statusCode, 201, r.body);
    return r.json().document;
  };
  const source = await create(
    '项目预算数据',
    pasteProjectCells(readProjectSheet(emptyProjectSheet(['名称', '预算'])), 1, 0, '场地\t1'),
  );
  const blocks = ['预算汇报', '预算留档', '签字数值'].map((title, i) =>
    writeOfficeBlock({
      kind: 'chart',
      chart: {
        title,
        kind: 'bar',
        headers: ['名称', '预算'],
        rows: [['场地', '1']],
        source: { documentId: source.id, version: 1, mode: i === 2 ? 'pinned' : 'follow' },
      },
    }),
  );
  const report = await create('开支审阅', blocks.join('\n'));
  browser = await chromium.launch();
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  await context.addCookies([
    { name: 'xiutu_session', value: f.actors.owner.cookie.split('=')[1], url: origin },
  ]);
  const p = await context.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const go = (d) => p.goto(origin + '/#/studio?project=' + f.projectId + '&document=' + d.id);
  const button = (n) => p.getByRole('button', { name: n, exact: true });
  const stored = async (d, ver) =>
    (await f.call('GET', '/v1/documents/' + d.id + '/versions/' + ver)).json().document;
  async function version(d, ver) {
    for (let i = 0; i < 150; i++) {
      const found = await stored(d, ver);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 130));
    }
    throw Error('Document version was not saved');
  }
  await go(source);
  const cell = p.getByRole('textbox', { name: 'B2', exact: true });
  await cell.fill('24');
  await cell.press('Tab');
  await button('保存文档').click();
  let updated = await version(source, 2);
  assert.equal(readProjectSheet(updated.body).table.rows[0][1], '24');
  await go(report);
  await p.getByText(/更新差异预览/).click();
  const diff = p.locator('.document-source-update');
  assert.equal(await diff.getByRole('checkbox').count(), 2);
  await diff.getByRole('checkbox').nth(1).uncheck();
  await p.screenshot({ path: resolve(out, 'linked-charts.png') });
  await diff.getByRole('button').click();
  await button('保存文档').click();
  updated = await version(report, 2);
  const values = updated.body
    .split('\n')
    .map(readOfficeBlock)
    .filter(Boolean)
    .map((b) => [b.chart.title, b.chart.rows[0][1], b.chart.source.version]);
  assert.deepEqual(values, [
    ['预算汇报', '24', 2],
    ['预算留档', '1', 1],
    ['签字数值', '1', 1],
  ]);
  await p.reload();
  await p.getByText(/更新差异预览/).click();
  assert.equal(await p.locator('.document-source-update').getByRole('checkbox').count(), 1);
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(out, 'linked-charts.json'),
    JSON.stringify({ sourceVersion: 2, charts: values, remainingUpdates: 1, errors }, null, 2),
  );
  console.log(
    'Saved a real sheet edit, selected one of two pending charts, persisted its update and verified the pinned version and the remaining update after reload.',
  );
} finally {
  await browser?.close();
  if (app) await app.close();
  await f?.close();
}
