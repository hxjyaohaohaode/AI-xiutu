import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';
import {
  emptyProjectSheet,
  pasteProjectCells,
  readProjectSheet,
} from '@ai-xiutu/contracts/office-data';
import { collaborationFixture } from '../../apps/api/test/collaboration-fixture.ts';

const db = process.env.TEST_DATABASE_URL,
  port = Number(process.env.BROWSER_WEB_PORT ?? 4192);
if (process.env.CI !== 'true' || !db || !new URL(db).pathname.includes('test'))
  throw Error('Disposable test database required');
process.env.NODE_ENV = 'test';
const origin = 'http://127.0.0.1:' + port,
  out = resolve(process.env.BROWSER_ARTIFACT_DIR ?? 'artifacts/catalog-verification/records');
await mkdir(out, { recursive: true });
let f, browser, web, activePage;
try {
  f = await collaborationFixture(db, { origin });
  await f.app.listen({ host: '127.0.0.1', port: 0 });
  process.env.PORT = String(f.app.server.address().port);
  web = await preview({
    configFile: resolve('apps/web/vite.config.ts'),
    preview: { host: '127.0.0.1', port, strictPort: true },
  });
  const headers = ['事项', '状态', '开始日期', '结束日期', '费用'];
  const sample =
    '布展\t待办\t2026-11-29\t2026-12-02\t25\n归档\t完成\t2026-11-30\t2026-11-30\t30\n待补日期\t待办\t2026-02-30\t\t8';
  const body = pasteProjectCells(readProjectSheet(emptyProjectSheet(headers)), 1, 0, sample);
  const made = await f.call('POST', '/v1/projects/' + f.projectId + '/documents', {
    title: '陶艺展日程',
    body,
  });
  assert.equal(made.statusCode, 201);
  const doc = made.json().document;
  const stored = async () => {
    const r = await f.call('GET', '/v1/projects/' + f.projectId + '/documents');
    return r.json().documents.find((d) => d.id === doc.id);
  };
  browser = await chromium.launch();
  const errors = [],
    screens = [];
  async function enter(actor) {
    const c = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    });
    await c.addCookies([
      { name: 'xiutu_session', value: f.actors[actor].cookie.split('=')[1], url: origin },
    ]);
    const p = await c.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(origin + '/#/studio?project=' + f.projectId + '&document=' + doc.id);
    await p.getByRole('combobox', { name: '数据视图', exact: true }).waitFor({ timeout: 30000 });
    return p;
  }
  async function mode(p, name) {
    await p.getByRole('combobox', { name: '数据视图', exact: true }).click();
    await p.getByRole('option', { name, exact: true }).click();
  }
  const p = await enter('owner');
  activePage = p;
  async function save() {
    const b = p.getByRole('button', { name: '保存文档', exact: true });
    if (await b.isEnabled()) await b.click();
    await b.waitFor();
  }
  await mode(p, '录入表单');
  for (const [k, v] of [
    ['事项', '=未执行的表单文字'],
    ['状态', '待办'],
    ['开始日期', '2026-12-01'],
    ['结束日期', '2026-12-03'],
    ['费用', '18'],
  ])
    await p.locator('.sheet-entry').getByLabel(k, { exact: true }).fill(v);
  await p.getByRole('button', { name: '添加记录', exact: true }).click();
  await p.getByText('记录已写入工作表。').waitFor();
  await mode(p, '分组看板');
  const item = p
    .locator('.sheet-board article')
    .filter({ has: p.getByText('布展', { exact: true }) });
  const target = p
    .locator('.sheet-board section')
    .filter({ has: p.getByRole('heading', { name: '完成', exact: true }) });
  await item.dragTo(target);
  await target
    .locator('strong')
    .filter({ hasText: /^布展$/ })
    .waitFor();
  await save();
  let sheet = readProjectSheet((await stored()).body);
  assert.deepEqual(sheet.table.rows[0], ['布展', '完成', '2026-11-29', '2026-12-02', '25']);
  assert.equal(sheet.table.rows[3][0], '=未执行的表单文字');
  assert.equal(sheet.table.formulas?.A5, undefined);
  await mode(p, '日历视图');
  const cal = p.getByRole('region', { name: '日历视图', exact: true });
  await cal.getByLabel('开始日期字段', { exact: true }).selectOption('2');
  await cal.getByLabel('结束日期字段', { exact: true }).selectOption('3');
  await cal.getByLabel('查看月份').fill('2026-12');
  await cal.getByRole('button', { name: '2026-12-01，2 条记录', exact: true }).click();
  await cal.getByRole('button', { name: '布展', exact: true }).waitFor();
  await cal.getByRole('button', { name: '=未执行的表单文字', exact: true }).waitFor();
  await cal.getByRole('button', { name: '2026-12-03，1 条记录', exact: true }).waitFor();
  await cal.locator('summary').click();
  await cal.getByRole('button', { name: '待补日期', exact: true }).waitFor();
  await save();
  for (const [width, height] of [
    [1440, 900],
    [820, 1100],
    [390, 844],
    [844, 390],
  ]) {
    await p.setViewportSize({ width, height });
    await cal.scrollIntoViewIfNeeded();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1);
    await p.screenshot({
      path: resolve(out, '项目记录日历-' + width + '.png'),
      animations: 'disabled',
    });
    screens.push({ width, height, overflow });
  }
  await p.setViewportSize({ width: 1440, height: 900 });
  await cal.getByRole('button', { name: '布展', exact: true }).click();
  const cell = p.getByRole('textbox', { name: 'C2', exact: true });
  assert.equal(await cell.getAttribute('data-selected'), 'true');
  assert.equal(await cell.inputValue(), '2026-11-29');
  await mode(p, '日历视图');
  await save();
  const before = await stored();
  assert.equal(readProjectSheet(before.body).view.mode, 'calendar');
  await p.getByRole('button', { name: '版本历史', exact: true }).click();
  const history = p.getByRole('dialog', { name: '版本历史' });
  await history.getByText('订阅此文档的变更', { exact: true }).click();
  const url = new URL(await history.getByLabel('文档变更订阅地址', { exact: true }).inputValue());
  assert.equal(url.origin, origin);
  assert.equal(url.pathname, '/v1/documents/' + doc.id + '/changes');
  assert.equal(url.searchParams.get('after'), 'v1.' + doc.id + '.' + before.version);
  const empty = await p.request.get(url.href);
  assert.equal(empty.status(), 200);
  assert.deepEqual((await empty.json()).events, []);
  const reader = await enter('viewer');
  await mode(reader, '分组看板');
  assert.ok(await reader.getByLabel('移动记录到分组').first().isDisabled());
  await mode(reader, '记录列表');
  await reader.getByLabel('筛选记录').fill('布展');
  await reader.getByText('1 条记录', { exact: true }).waitFor();
  assert.equal((await stored()).version, before.version);
  await reader.reload();
  await reader.getByRole('region', { name: '日历视图' }).waitFor();
  assert.equal(
    (await f.call('GET', '/v1/documents/' + doc.id + '/versions/1', undefined, 'outsider'))
      .statusCode,
    404,
  );
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(out, 'records.json'),
    JSON.stringify(
      {
        views: 5,
        documentChangeFeed: true,
        formSaved: true,
        formulaLikeAnswerLiteral: true,
        boardDragged: true,
        changedOnlyGroup: true,
        calendarRange: true,
        invalidDatesRetained: true,
        sameGridCell: 'C2',
        readerViewIsolated: true,
        outsiderDenied: true,
        screens,
        errors,
      },
      null,
      2,
    ),
  );
  console.log(
    'Verified form-to-record creation, board drag, calendar date spans, source-cell navigation, reader isolation and reload.',
  );
} catch (error) {
  if (activePage)
    console.error(
      'Sheet state',
      await activePage
        .locator('.sheet-views')
        .evaluateAll((items) =>
          items.map((el) => ({
            text: el.textContent?.slice(0, 260),
            calendars: el.querySelectorAll('.sheet-calendar').length,
            labels: [...el.querySelectorAll('label')].map((x) => x.childNodes[0]?.textContent),
          })),
        ),
      await activePage.getByRole('alert').allTextContents(),
    );
  throw error;
} finally {
  await browser?.close();
  if (web) await new Promise((r) => web.httpServer.close(r));
  await f?.close();
}
