import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { officeMenu } from './studio-navigation.mjs';
import { timelineProof } from './connected-timeline.mjs';
import { photoProof } from './connected-photos.mjs';
import { chartProof } from './connected-charts.mjs';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { readPresentation } from '@ai-xiutu/contracts';
import {
  emptyProjectSheet,
  pasteProjectCells,
  readProjectSheet,
  setProjectSheetView,
  defaultSheetView,
} from '@ai-xiutu/contracts/office-data';
import { collaborationFixture } from '../../apps/api/test/collaboration-fixture.ts';

const db = process.env.TEST_DATABASE_URL;
if (process.env.CI !== 'true' || !db || !new URL(db).pathname.includes('test'))
  throw Error('Disposable DB required');
const port = Number(process.env.BROWSER_WEB_PORT ?? 4227),
  origin = 'http://127.0.0.1:' + port;
const out = resolve(process.env.BROWSER_ARTIFACT_DIR ?? 'artifacts/catalog-verification/connected');
await mkdir(out, { recursive: true });
const report = { frames: [], errors: [] };
let f, server, browser, active;
const named = (root, name) => root.getByRole('button', { name, exact: true });
const label = (root, name) => root.getByLabel(name, { exact: true });
const route = (id) => origin + '/#/studio?project=' + f.projectId + '&document=' + id;
const projectDocs = () => f.call('GET', '/v1/projects/' + f.projectId + '/documents');
const stored = async (title) =>
  (await projectDocs()).json().documents.find((d) => d.title === title);
async function until(get, context) {
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    const item = await get();
    if (item) return item;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error(context);
}
async function context(role) {
  const ctx = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    acceptDownloads: true,
  });
  if (role)
    await ctx.addCookies([
      { name: 'xiutu_session', value: f.actors[role].cookie.split('=')[1], url: origin },
    ]);
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  p.on('pageerror', (e) => report.errors.push(e.message));
  active = p;
  return p;
}
async function capture(p, el, feature) {
  for (const [width, height] of [
    [1440, 900],
    [820, 1100],
    [390, 844],
    [844, 390],
  ]) {
    await p.setViewportSize({ width, height });
    await el.scrollIntoViewIfNeeded();
    const b = await el.boundingBox();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(
      b &&
        b.x >= -1 &&
        b.x + b.width <= width + 1 &&
        b.y >= -1 &&
        b.y + b.height <= height + 2 &&
        overflow <= 1,
      JSON.stringify({ feature, width, b, overflow }),
    );
    const file = feature + '-' + width + '.png';
    await p.screenshot({ path: resolve(out, file), animations: 'disabled' });
    report.frames.push({ feature, width, height, overflow, file });
  }
  await p.setViewportSize({ width: 1440, height: 900 });
}
async function download(p, ext, file) {
  await officeMenu(p,'文件操作');
  await p.getByRole('combobox', { name: '下载文件', exact: true }).click();
  const event = p.waitForEvent('download', { timeout: 20000 });
  await p
    .getByRole('option')
    .filter({ hasText: '.' + ext })
    .first()
    .click();
  const d = await event;
  await d.saveAs(resolve(out, file));
}
async function answer(p, dept, time, quantity, note) {
  const entry = p.locator('.sheet-entry');
  await label(entry, '组别').selectOption(dept);
  await label(entry, '日期').fill(time);
  await label(entry, '场次').selectOption('上午');
  await label(entry, '数量').fill(quantity);
  await label(entry, '备注').fill(note);
  await named(entry, '提交回答').click();
  await entry.getByText('记录已写入工作表。').waitFor();
}
try {
  f = await collaborationFixture(db, { origin });
  await f.app.listen({ host: '127.0.0.1', port: 0 });
  process.env.PORT = String(f.app.server.address().port);
  server = await preview({
    configFile: resolve('apps/web/vite.config.ts'),
    preview: { host: '127.0.0.1', port, strictPort: true },
  });
  browser = await chromium.launch();
  const focus = process.argv[2] ?? 'office';
  if (focus === 'photos' || focus === 'charts' || focus === 'timeline') {
    const p = await context('owner');
    const policy = (await f.call('GET', '/v1/spaces/' + f.teamId + '/sharing-policy')).json()
      .policy;
    await f.call('PUT', '/v1/spaces/' + f.teamId + '/sharing-policy', {
      ...policy,
      allowDocumentLinks: true,
    });
    report[focus] =
      focus === 'photos'
        ? await photoProof({ f, p, out, origin, route, stored, until, capture, download })
        : focus === 'timeline'
          ? await timelineProof({ p, origin, out, until, capture })
          : await chartProof({ f, context, origin, out, capture });
    assert.deepEqual(report.errors, []);
    await writeFile(resolve(out, focus + '.json'), JSON.stringify(report, null, 2));
    console.log('Verified', focus, report.frames.length, 'responsive frames.');
  } else {
    const initial = readProjectSheet(emptyProjectSheet(['组别', '日期', '场次', '数量', '备注']));
    const populated = readProjectSheet(
      pasteProjectCells(
        initial,
        1,
        0,
        '陶艺\t2026-11-27\t上午\t10\t隐私样例甲\n陶艺\t2026-11-28\t下午\t20\t隐私样例乙\n织造\t2026-11-28\t下午\t30\t隐私样例丙',
      ),
    );
    const form = {
      id: randomUUID(),
      collecting: true,
      once: false,
      questions: [
        { column: 0, type: 'single', options: ['陶艺', '织造'], required: true },
        { column: 1, type: 'date', required: true },
        { column: 2, type: 'single', options: ['上午', '下午'], required: true },
        { column: 3, type: 'number', required: true, min: 0, max: 200 },
        { column: 4, type: 'text', required: false },
      ],
    };
    const created = await f.call('POST', '/v1/projects/' + f.projectId + '/documents', {
      title: '开放日协作登记',
      body: setProjectSheetView(populated, { ...defaultSheetView, mode: 'form', form }),
    });
    assert.equal(created.statusCode, 201, created.body);
    const sheet = created.json().document;
    const member = await context('viewer');
    await member.goto(route(sheet.id));
    await answer(member, '陶艺', '2026-11-29', '40', '=这是一条私人回答');
    const p = await context('owner');
    await p.goto(route(sheet.id));
    async function analysis() {
      await p.getByRole('combobox', { name: '数据视图', exact: true }).click();
      await p.getByRole('option', { name: '数据透视', exact: true }).click();
      return p.getByRole('dialog', { name: '数据透视', exact: true });
    }
    let pane = await analysis();
    await label(pane, '汇总方式').selectOption('average');
    await label(pane, '数值字段').selectOption('数量');
    await pane.getByText('拆列与筛选', { exact: true }).click();
    await label(pane, '列字段').selectOption('场次');
    await label(pane, '期间字段').selectOption('日期');
    await label(pane, '开始日期').fill('2026-11-27');
    await label(pane, '结束日期').fill('2026-11-29');
    const grid = pane.getByRole('region', { name: '透视结果' });
    const drag = async (field, target) => {
      await pane
        .locator('.pivot-field-list [draggable]')
        .filter({ hasText: new RegExp('^' + field + '$') })
        .dragTo(label(pane, target).locator('..'));
      assert.equal(await label(pane, target).inputValue(), field);
    };
    await drag('日期', '行字段');
    for (const [grain, rows] of [
      ['day', 3],
      ['month', 1],
      ['quarter', 1],
    ]) {
      await label(pane, '时间粒度').selectOption(grain);
      assert.equal(await grid.locator('tbody tr').count(), rows);
    }
    await label(pane, '时间粒度').selectOption('value');
    await drag('组别', '行字段');
    await drag('数量', '数值字段');
    await label(pane, '列字段').selectOption('');
    await drag('场次', '列字段');
    await drag('组别', '筛选字段');
    await label(pane, '取值等于').selectOption('织造');
    assert.equal(await named(grid, '织造 · 合计').textContent(), '30');
    await label(pane, '筛选字段').selectOption('');
    await label(pane, '前 N 项，其余合并').fill('1');
    assert.equal(await grid.locator('tbody tr').first().locator('th').textContent(), '织造');
    assert.equal(await named(grid, '其他 · 合计').textContent(), '23.3333333333333');
    await label(pane, '前 N 项，其余合并').fill('');
    assert.equal(await named(grid, '陶艺 · 上午').textContent(), '25');
    assert.equal(await named(grid, '全部参与记录').textContent(), '25');
    await named(grid, '陶艺 · 上午').click();
    const drill = pane.getByRole('region', { name: '参与明细' });
    assert.equal(await drill.locator('button').count(), 3);
    await capture(p, pane, '透视与明细');
    await named(drill, '第 5 行 · 陶艺').click();
    await until(() => p.locator('textarea[aria-label="D5"]').count(), 'source grid');
    assert.equal(await label(p, 'D5').inputValue(), '40');
    const save = named(p, '保存文档');
    const unchanged = await stored(sheet.title);
    assert.equal(readProjectSheet(unchanged.body).view.mode, 'form');
    assert.equal(unchanged.version, 2);
    await named(p, '返回数据透视').click();
    pane = p.getByRole('dialog', { name: '数据透视', exact: true });
    assert.equal(await label(pane, '汇总方式').inputValue(), 'average');
    assert.equal(
      await named(pane.getByRole('region', { name: '透视结果' }), '陶艺 · 上午').textContent(),
      '25',
    );
    await pane.getByText('生成汇总周报', { exact: true }).click();
    await label(pane, '周报名称').fill('开放日参与周报');
    await named(pane, '生成周报').click();
    await pane.waitFor({ state: 'hidden' });
    const weekly = await until(() => stored('开放日参与周报'), 'report created');
    assert.match(weekly.body, /\| 陶艺 \| 25 \| 20 \| 23\.3333333333333 \|/);
    const originView = p.locator('.report-origin');
    await officeMenu(p,'来源与引用');
    await originView.locator('summary').click();
    await named(originView, sheet.title).click();
    await p.getByRole('combobox', { name: '数据视图' }).waitFor();
    await download(p, 'xlsx', '登记源表.xlsx');
    await member.reload();
    await answer(member, '织造', '2026-11-29', '60', '额外隐私样例');
    const latestSheet = await stored(sheet.title);
    await named(p, '返回 ' + weekly.title).click();
    await officeMenu(p,'来源与引用');
    await originView.locator('summary').click();
    await originView.getByRole('button', { name: /从源表刷新/ }).click();
    const refreshed = await until(async () => {
      const x = await stored(weekly.title);
      return x.version > weekly.version && x;
    }, 'refresh');
    assert.match(refreshed.body, /\| 织造 \| 60 \| 30 \| 45 \|/);
    assert.match(refreshed.body, /有效数值 5/);
    for (const secret of ['这是一条私人回答', '额外隐私样例', '隐私样例甲', sheet.id, '备注'])
      assert.ok(!refreshed.body.includes(secret));
    await download(p, 'docx', '开放日参与周报.docx');
    console.log('Verified source-linked report refresh.');
    await officeMenu(p,'文件操作');
    await named(p, '制作汇报演示').click();
    const review = p.getByRole('dialog', { name: '审阅演示提纲' });
    await named(review, '生成幻灯片').click();
    const deck = await until(() => stored(weekly.title + ' · 汇报演示'), 'linked presentation');
    const parsed = readPresentation(deck.body);
    assert.deepEqual(parsed.source, { documentId: weekly.id, version: refreshed.version });
    assert.ok(parsed.slides.some((s) => s.elements.some((e) => e.kind === 'chart')));
    await download(p, 'pptx', '开放日参与汇报.pptx');
    const policy = (await f.call('GET', '/v1/spaces/' + f.teamId + '/sharing-policy')).json()
      .policy;
    await f.call('PUT', '/v1/spaces/' + f.teamId + '/sharing-policy', {
      ...policy,
      allowDocumentLinks: true,
    });
    const shared = (
      await f.call('POST', '/v1/documents/' + weekly.id + '/share-links', {
        expiresInDays: 7,
        allowDownload: true,
      })
    ).json();
    const publicReply = await f.app.inject({
      method: 'GET',
      url: '/v1/shared/documents/' + shared.token,
    });
    assert.equal(publicReply.statusCode, 200);
    assert.match(publicReply.json().document.body, /\| 织造 \| 60 \| 30 \| 45 \|/);
    for (const v of [sheet.id, '备注', '额外隐私样例', 'V4 project'])
      assert.ok(!publicReply.body.includes(v));
    report.collection = {
      initial: 3,
      submittedByReader: 2,
      firstGrandMean: 25,
      updatedGrandMean: 32,
      firstDrillRow: 5,
      firstDrillValue: 40,
      firstEventSourceVersion: weekly.version,
      sourceAfterResponses: latestSheet.version,
      linkedPresentationPages: parsed.slides.length,
      dragFields: 4,
      timeGrain: ['day', 'month', 'quarter'],
      topWithWeightedOthers: true,
      drillKeepsCollectionOpen: true,
      aggregatePublicRead: true,
      sourceFieldsAbsent: true,
    };

    // Follow the pinned source into its current owner-scoped editor, and walk the
    // entire chain back without a project list or a new tab.
    await officeMenu(p,'页面与对象属性');
    const settings = p.getByText('放映与页面设置', { exact: true });
    const pageSettings = p.locator('details.slide-more').filter({ has: settings });
    if ((await pageSettings.getAttribute('open')) === null) await settings.click();
    const notes = pageSettings.getByRole('textbox');
    const speakerNote = '策展人现场答疑用的私人讲稿';
    await notes.fill((await notes.inputValue()) + '\n' + speakerNote);
    await named(p, '添加幻灯片').click();
    await officeMenu(p,'页面与对象属性');
    await label(p, '页面名称').fill('策展人追加页');
    if (await save.isEnabled()) await save.click();
    const annotated = await until(async () => {
      const d = await stored(deck.title),
        slides = readPresentation(d?.body ?? '')?.slides;
      return (
        slides?.length === 3 &&
        slides[0].notes.includes(speakerNote) &&
        slides.some((s) => s.name === '策展人追加页') &&
        d
      );
    }, 'authored slides and notes');
    await officeMenu(p,'来源与引用');
    await p.getByRole('button', { name: /查看来源文档 V/ }).click();
    const pinned = p.getByRole('dialog', { name: weekly.title, exact: true });
    await named(pinned, '打开当前来源文档').click();
    await officeMenu(p,'来源与引用');
    await originView.locator('summary').click();
    await named(originView, sheet.title).click();
    await p.getByRole('combobox', { name: '数据视图' }).waitFor();
    await member.reload();
    await answer(member, '织造', '2026-11-29', '80', '这份原始回答只留给项目成员');
    await named(p, '返回 ' + weekly.title).click();
    await officeMenu(p,'来源与引用');
    await originView.locator('summary').click();
    await originView.getByRole('button', { name: /从源表刷新/ }).click();
    const newest = await until(async () => {
      const d = await stored(weekly.title);
      return d.version > refreshed.version && d;
    }, 'six responses');
    await named(p, '返回 ' + deck.title).click();
    await officeMenu(p,'来源与引用');
    const update = p
      .locator('details')
      .filter({ has: p.locator('summary').filter({ hasText: '更新演示数据' }) })
      .last();
    await update.locator('summary').first().click();
    await update.getByRole('button', {name:'采用周报数据'}).or(update.getByRole('alert')).first().waitFor();
    assert.equal(await update.getByRole('alert').count(), 0, await update.innerText());
    assert.ok((await update.innerText()).includes('32 → 40'), await update.innerText());
    await capture(p, update, '演示回源与数据更新');
    await named(update, '采用周报数据').click();
    if (await save.isEnabled()) await save.click();
    const revised = await until(async () => {
      const d = await stored(deck.title),
        slides = readPresentation(d.body);
      return slides?.source?.version === newest.version && d;
    }, 'save data into the same presentation');
    const nextDeck = readPresentation(revised.body),
      originalDeck = readPresentation(annotated.body);
    assert.deepEqual(
      nextDeck.slides.map((s) => s.id),
      originalDeck.slides.map((s) => s.id),
    );
    assert.deepEqual(
      nextDeck.slides.find((s) => s.name === '策展人追加页'),
      originalDeck.slides.find((s) => s.name === '策展人追加页'),
    );
    assert.ok(nextDeck.slides[0].notes.includes(speakerNote));
    assert.ok(nextDeck.slides[0].elements.some((el) => el.kind === 'text' && el.text === '40'));
    const dataChart = nextDeck.slides[0].elements.find((el) => el.kind === 'chart');
    assert.deepEqual(
      dataChart.chart.rows.map((r) => Number(r[1])),
      [70 / 3, (30 + 60 + 80) / 3].map((n) => Number(n.toPrecision(15))),
    );
    await download(p, 'pptx', '六条报名更新后的原演示.pptx');
    const deckLink = await f.call('POST', '/v1/documents/' + revised.id + '/share-links', {expiresInDays: 7, allowDownload: true});
    assert.equal(deckLink.statusCode, 201);
    const publicDeckReply = await f.app.inject({method:'GET', url:'/v1/shared/documents/'+deckLink.json().token});
    assert.equal(publicDeckReply.statusCode,200);
    const audience = readPresentation(publicDeckReply.json().document.body);
    assert.equal(audience.source,undefined);
    assert.ok(audience.slides[0].elements.some(el=>el.kind==='text' && el.text==='40'));
    assert.ok(audience.slides.every(s=>!s.notes));
    for (const secret of [sheet.id,weekly.id,speakerNote]) assert.ok(!publicDeckReply.body.includes(secret));
    report.collection.sameDeckRefresh = {
      publicAggregateOnly: true,
      reportVersion: newest.version,
      previousSummary: 32,
      updatedSummary: 40,
      originalPageIdsKept: true,
      speakerNotesKept: true,
      personalPageKept: true,
      presentationVersions: [annotated.version, revised.version],
      linkedRoundTrip: ['演示', '周报', '源表', '周报', '演示'],
    };
    await officeMenu(p,'文件操作');
    await named(p, '打开文件').filter({ visible: true }).first().click();
    const center = p.getByRole('dialog', { name: '文件中心' });
    await label(center, '打开文件').setInputFiles(resolve(out, '陶艺记录原稿.docx'));
    await center.getByText(/将把 1 张内嵌图片/).waitFor();
    await named(center, '保存为项目文档').click();
    await center.waitFor({ state: 'hidden' });
    const before = await until(() => stored('陶艺记录原稿'), 'doc import');
    assert.ok(
      before.formatting.paragraphs.some((s) =>
        s.runs.some((r) => r.link === 'https://example.org/pottery'),
      ),
    );
    await officeMenu(p, '插入与页面工具');
    await named(p, '套用样稿排版').click();
    const style = p.getByRole('dialog', { name: '套用样稿排版' });
    await label(style, '本机 Word 样稿').setInputFiles(resolve(out, '继承样式样稿.docx'));
    const first = style.locator('.sample-lines li').filter({ hasText: '沿器口描出曲线' });
    await first.waitFor();
    assert.equal(
      await style
        .locator('.sample-lines summary')
        .filter({ hasText: /^\s*\|/ })
        .count(),
      0,
    );
    await first.locator('summary').click();
    await first.getByText(/样稿格式.*16 pt.*18 pt/).waitFor();
    await named(style, '全不选').click();
    await first.getByRole('checkbox').check();
    const layout = label(style, '全文默认样式');
    if (await layout.count()) await layout.uncheck();
    // A distinct sample sets the user's exact 36 pt format on an original starting at 9 pt.
    await label(style, '本机 Word 样稿').setInputFiles(resolve(out, '36磅首行样稿.docx'));
    await style.getByText('36磅首行样稿', { exact: false }).first().waitFor({ state: 'attached' });
    await first.getByText(/样稿格式.*36 pt/).waitFor({ state: 'attached' });
    await named(style, '全不选').click();
    await first.getByRole('checkbox').check();
    const exactCopy = p.waitForEvent('download');
    await label(style, '选段另存 Word 原稿副本').setInputFiles(resolve(out, '陶艺记录原稿.docx'));
    await (await exactCopy).saveAs(resolve(out, '陶艺记录36磅原件副本.docx'));
    await label(style, '本机 Word 样稿').setInputFiles(resolve(out, '继承样式样稿.docx'));
    await first.getByText(/样稿格式.*18 pt/).waitFor({ state: 'attached' });
    await named(style, '全不选').click();
    await first.getByRole('checkbox').check();
    if (await layout.count()) await layout.uncheck();
    if (!((await first.locator('details').getAttribute('open')) === ''))
      await first.locator('summary').click();
    await first.getByText(/样稿格式.*18 pt/).waitFor();
    await capture(p, style, '样稿逐段选择');
    const fetchCopy = p.waitForEvent('download');
    await label(style, '选段另存 Word 原稿副本').setInputFiles(resolve(out, '陶艺记录原稿.docx'));
    await (await fetchCopy).saveAs(resolve(out, '陶艺记录选段原件副本.docx'));
    await named(style, '应用到当前文档').click();
    await style.waitFor({ state: 'hidden' });
    if (await save.isEnabled()) await save.click();
    const after = await until(async () => {
      const d = await stored(before.title);
      return d.version > before.version && d;
    }, 'selected paragraphs');
    assert.equal(after.body, before.body);
    assert.ok(!after.body.includes('这段样稿内容'));
    const index = after.body.split('\n').findIndex((s) => s.includes('沿器口描出曲线'));
    const changed = after.formatting.paragraphs.find((v) => v.line === index);
    assert.equal(changed.firstLine, 18);
    assert.equal(changed.align, 'right');
    assert.ok(changed.runs.some((r) => r.size === 16));
    assert.ok(changed.runs.some((r) => r.link === 'https://example.org/pottery'));
    assert.deepEqual(
      after.formatting.paragraphs.filter((i) => i.line !== index),
      before.formatting.paragraphs.filter((i) => i.line !== index),
    );
    await download(p, 'docx', '陶艺记录选段排版.docx');
    report.word = {
      selectedParagraphs: 1,
      bodyAndPictureIdentical: true,
      hyperlink: 'https://example.org/pottery',
      inheritedFontPoints: 16,
      inheritedFirstLine: 18,
      derivedAlignment: 'right',
      unselectedIdentical: true,
      donorTextAbsent: true,
      savedSelectedOriginalCopy: true,
    };
    console.log('Verified selective Word formatting.');
    assert.deepEqual(report.errors, []);
    await writeFile(resolve(out, 'browser.json'), JSON.stringify(report, null, 2));
    console.log(
      'Verified connected collection, pivot drill, refreshed report, presentation and selective Word round trip.',
      report.frames.length,
      'frames',
    );
  }
} catch (e) {
  console.error(e);
  if (active)
    await active.screenshot({ path: resolve(out, 'failure.png'), timeout: 2500 }).catch(() => {});
  throw e;
} finally {
  await browser?.close();
  if (server) await new Promise((r) => server.httpServer.close(r));
  await f?.close();
}
