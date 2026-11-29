import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { PDFDocument } from 'pdf-lib';
import { unzipSync, strFromU8 } from 'fflate';
import { collaborationFixture } from '../../apps/api/test/collaboration-fixture.ts';

const db = process.env.TEST_DATABASE_URL;
if (!db || !new URL(db).pathname.includes('test') || process.env.CI !== 'true')
  throw Error('Use a disposable test database.');
const port = Number(process.env.BROWSER_WEB_PORT ?? 4371),
  origin = 'http://127.0.0.1:' + port;
const output = resolve(process.env.BROWSER_ARTIFACT_DIR ?? 'artifacts/catalog-verification/immersive');
const generatedFixtures = process.env.IMMERSIVE_OFFICE_FIXTURES === 'generated';
const sources = generatedFixtures ? resolve(output, 'inputs') : resolve('artifacts/catalog-verification/connected');
if (generatedFixtures) {
  const { writeImmersiveOfficeFixtures } = await import('./immersive-office-fixtures.mjs');
  await writeImmersiveOfficeFixtures(sources);
}
const sizes = [
  [1440, 900],
  [820, 1100],
  [390, 844],
  [844, 390],
];
const report = { formats: {}, frames: [], errors: [] };
const name = (root, label) => root.getByRole('button', { name: label, exact: true });
await mkdir(output, { recursive: true });
let f, server, browser, page;
async function menu(label, open = true) {
  const trigger = name(page, label);
  if (((await trigger.getAttribute('aria-expanded')) === 'true') !== open) await trigger.click();
}
async function fileCenter() {
  await menu('文件操作');
  await name(page, '打开文件').click();
  return page.getByRole('dialog', { name: '文件中心', exact: true });
}
async function openFile(file) {
  const center = await fileCenter();
  await center.getByLabel('打开文件', { exact: true }).setInputFiles(file);
  await center.locator('.fc-viewer').waitFor();
  return center;
}
async function importFile(file, label) {
  const center = await openFile(file);
  await name(center, label).click();
  await center.waitFor({ state: 'hidden' });
}
async function capture(format, selector, options = {}) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    const target = page.locator(selector).first();
    await target.waitFor();
    if (format.startsWith('PDF'))
      await page.waitForFunction(() => {
        const paper = document.querySelector('.fc-pdf-paper');
        return paper?.dataset.rendered?.endsWith(
          ':' +
            Math.floor(
              document.querySelector('.fc-pdf-viewport').getBoundingClientRect().width -
                parseFloat(
                  getComputedStyle(document.querySelector('.fc-pdf-viewport')).paddingLeft,
                ) -
                parseFloat(
                  getComputedStyle(document.querySelector('.fc-pdf-viewport')).paddingRight,
                ),
            ),
        );
      });
    const result = await target.evaluate((node) => {
      const b = node.getBoundingClientRect(),
        fc = node.closest('.fc-scrim');
      const shell = fc || node.closest('.office-immersive-root');
      const header = shell
        .querySelector(fc ? '.fc-viewer-head' : '.office-file-bar')
        .getBoundingClientRect();
      const shown = (selector) =>
        [...shell.querySelectorAll(selector)].some(
          (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden',
        );
      const middle = document.elementFromPoint(
        innerWidth / 2,
        Math.max(header.bottom + 1, Math.min(innerHeight - 10, b.y + 24)),
      );
      return {
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        headerTop: header.top,
        headerHeight: header.height,
        headerHit: shell.contains(document.elementFromPoint(innerWidth / 2, header.height / 2)),
        overflow: Math.max(
          document.documentElement.scrollWidth - innerWidth,
          shell.scrollWidth - shell.clientWidth,
        ),
        sideList: shown(fc ? '.fc-rail' : '.document-list, .slide-page-strip, .doc-outline'),
        heading: shown(fc ? '.fc-head' : '.view-heading'),
        contentHit: !!middle && (node.contains(middle) || middle === node),
        viewportOwnsFocus: fc
          ? fc.getAttribute('data-focusing-file') === 'true'
          : document.querySelector('.studio-workspace')?.inert,
      };
    });
    const {
      x,
      y,
      width: w,
      height: h,
      headerTop,
      headerHeight,
      overflow,
      sideList,
      heading,
      contentHit,
      viewportOwnsFocus,
    } = result;
    const message = JSON.stringify({ format, viewport: [width, height], ...result });
    assert.ok(Math.abs(x + w / 2 - width / 2) <= 12 && headerTop >= -1 && headerTop <= 1, message);
    assert.ok(
      y >= headerHeight - 1 &&
        y <= (options.maxTop ?? 160) &&
        w >= Math.min(width * 0.88, width > height && height < 500 ? 440 : 740) &&
        h > 100,
      message,
    );
    assert.ok(
      result.headerHit &&
        headerHeight <= 54 &&
        overflow <= 1 &&
        !sideList &&
        !heading &&
        contentHit &&
        viewportOwnsFocus,
      message,
    );
    const file = format + '-' + width + 'x' + height + '.png';
    await page.screenshot({ path: resolve(output, file), animations: 'disabled' });
    report.frames.push({ format, viewport: [width, height], ...result, file });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
async function exportProject(extension, file) {
  await menu('文件操作');
  await page.getByRole('combobox', { name: '下载文件', exact: true }).click();
  const event = page.waitForEvent('download');
  await page
    .getByRole('option')
    .filter({ hasText: '.' + extension })
    .first()
    .click();
  await (await event).saveAs(resolve(output, file));
  return unzipSync(new Uint8Array(await readFile(resolve(output, file))));
}
async function downloadCopy(center, file) {
  const event = page.waitForEvent('download');
  await name(center, '另存副本').click();
  await (await event).saveAs(resolve(output, file));
  await center.locator('.fc-title').filter({ hasText: '编辑副本' }).waitFor();
}
async function stored(title) {
  return (await f.call('GET', '/v1/projects/' + f.projectId + '/documents'))
    .json()
    .documents.find((x) => x.title === title);
}
async function savedFile(title, predicate) {
  const until = Date.now() + 18000;
  while (Date.now() < until) {
    const item = await stored(title);
    if (item && predicate(item)) return item;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw Error('Missing saved file: ' + title);
}
try {
  f = await collaborationFixture(db, { origin });
  await f.app.listen({ host: '127.0.0.1', port: 0 });
  process.env.PORT = String(f.app.server.address().port);
  server = await preview({
    configFile: resolve('apps/web/vite.config.ts'),
    preview: { host: '127.0.0.1', port, strictPort: true },
  });
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    acceptDownloads: true,
  });
  await context.addCookies([
    { name: 'xiutu_session', value: f.actors.owner.cookie.split('=')[1], url: origin },
  ]);
  page = await context.newPage();
  page.setDefaultTimeout(14000);
  page.on('pageerror', (error) => report.errors.push(error.message));
  const initial = await f.call('POST', '/v1/projects/' + f.projectId + '/documents', {
    title: '工坊开放日',
    body: '开放日的报名、场地与材料记录。',
  });
  assert.equal(initial.statusCode, 201);
  const route = (id) => origin + '/#/studio?project=' + f.projectId + '&document=' + id;
  await page.goto(route(initial.json().document.id));
  await importFile(resolve(sources, '陶艺记录原稿.docx'), '保存为项目文档');
  const body = page.locator('.doc-page [contenteditable=true]');
  await body.waitFor();
  const embedded = body.locator('img[data-picture-align=center]');
  await embedded.waitFor();
  const drawing = await embedded.boundingBox();
  assert.equal(drawing.width, 192);
  assert.equal(drawing.height, 128);
  await capture('Word', '.doc-page');
  await menu('文件操作');
  await name(page, '专注编辑').click();
  assert.equal(await page.locator('.office-file-bar').isVisible(), false);
  assert.equal(await page.locator('.doc-command-bar').isVisible(), false);
  await name(page, '显示编辑工具').press('Escape');
  assert.equal(await page.locator('.office-file-bar').isVisible(), true);
  const cell = body.getByRole('button', { name: /编辑单元格.*半透明/ });
  await cell.click();
  const cellDialog = page.getByRole('dialog', { name: '编辑单元格', exact: true });
  await cellDialog.getByRole('textbox').fill('半透明 · 青釉');
  await name(cellDialog, '应用').click();
  await body.getByRole('button', { name: /编辑单元格.*半透明 · 青釉/ }).waitFor();
  const wordTitle = await page.getByLabel('文档标题', { exact: true }).inputValue();
  await body.click();
  await body.press('Control+End');
  await body.press('Enter');
  await page.keyboard.insertText('展陈复核完成。');
  await body.press('Control+s');
  const word = await savedFile(
    wordTitle,
    (x) => x.body.includes('展陈复核完成。') && x.body.includes('| 上釉 | 半透明 · 青釉 |'),
  );
  await name(page, '文档列表').click();
  await page.locator('.document-list:visible').waitFor();
  await page
    .locator('.document-list')
    .getByRole('button', { name: new RegExp(wordTitle) })
    .first()
    .click();
  await body.getByText('展陈复核完成。', { exact: true }).waitFor();
  const wordCopy = await exportProject('docx', '已编辑-陶艺记录.docx');
  const xml = strFromU8(wordCopy['word/document.xml']);
  assert.match(xml, /展陈复核完成/);
  assert.match(xml, /半透明 · 青釉/);
  assert.match(xml, /<wp:extent[^>]*cx="1828800"[^>]*cy="1219200"/);
  report.formats.Word = {
    saved: '已编辑-陶艺记录.docx',
    pictureEMU: [1828800, 1219200],
    importedFrom: '陶艺记录原稿.docx',
    version: word.version,
    reopenedText: true,
    editableTableCell: true,
    focusReturn: true,
  };
  console.log('Word passed.');
  await importFile(resolve(sources, '开放日参与汇报.pptx'), '保存为演示');
  await page.locator('.slide-workspace .slide-canvas .slide-object').first().waitFor();
  await capture('PowerPoint', '.slide-workspace > .slide-canvas');
  const slideTitle = page
    .locator('.slide-select-object')
    .filter({ hasText: '开放日参与周报' })
    .first();
  await slideTitle.dblclick();
  const inlineText = page.getByRole('textbox', { name: '在幻灯片上编辑文字' });
  await inlineText.fill('工坊开放日回顾');
  await capture('PowerPoint-文字编辑', '.slide-workspace > .slide-canvas');
  await inlineText.press('Escape');
  await name(page, '撤销').click();
  await slideTitle.waitFor();
  await name(page, '重做').click();
  await page.locator('.slide-select-object').filter({ hasText: '工坊开放日回顾' }).waitFor();
  await page.locator('.slide-workspace .slide-canvas').click({ position: { x: 1, y: 1 } });
  await menu('幻灯片导航');
  await page.locator('.slide-page-strip button').first().click();
  await menu('页面与对象属性');
  const pageName = page.getByLabel('页面名称', { exact: true });
  await pageName.fill('开放日现场回顾');
  await name(page, '保存文档').click();
  const deck = await savedFile(
    await page.getByLabel('文档标题', { exact: true }).inputValue(),
    (x) => x.body.includes('开放日现场回顾') && x.body.includes('工坊开放日回顾'),
  );
  await page.reload();
  await menu('页面与对象属性');
  assert.equal(await pageName.inputValue(), '开放日现场回顾');
  await menu('页面与对象属性', false);
  const deckCopy = await exportProject('pptx', '已编辑-开放日汇报.pptx');
  assert.ok(
    Object.keys(deckCopy)
      .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .some((n) => strFromU8(deckCopy[n]).includes('工坊开放日回顾')),
  );
  report.formats.PowerPoint = {
    saved: '已编辑-开放日汇报.pptx',
    importedFrom: '开放日参与汇报.pptx',
    version: deck.version,
    reopenedSlideName: true,
    onCanvasText: true,
    undoRedo: true,
  };
  console.log('PowerPoint passed.');
  const markdown =
    '# 工坊开放日\n\n公共陶艺工作室 · 周末参观手记\n\n## 从泥料到器物\n\n每件作品旁都放有制作记录。沿着展桌，可以看到同一块泥料如何在手的压力下改变形状。\n\n## 参观安排\n\n| 场次 | 内容 |\n| --- | --- |\n| 上午 | 拉坯与修坯演示 |\n| 下午 | 釉色观察与交流 |\n\n参观结束后，请将作品编号和问题留在登记表中。';
  const html =
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;background:#f5f0e6;color:#312f29;font:17px/1.7 system-ui}main{max-width:850px;margin:0 auto;padding:clamp(24px,7vw,85px) clamp(20px,5vw,64px)}h1{font-family:Georgia,serif;font-size:clamp(35px,6vw,70px);font-weight:500;line-height:1.08;margin:.4em 0}h2{margin-top:2em;font-size:1.2em}hr{border:0;border-top:1px solid #bdb6aa}small{color:#66523e}ul{padding-left:1.5em}</style><title>工坊开放日</title></head><body><main><small>公共陶艺工作室</small><h1>泥与火的周末</h1><p>从捏塑、修坯到入窑，跟随三件器物走完一次制作过程。</p><hr><h2>参观安排</h2><ul><li>上午十点，在展桌旁观看修坯演示。</li><li>下午两点，和作者一起记录釉色。</li></ul></main></body></html>';
  for (const [format, filename, source, marker] of [
    ['Markdown', '参观手记.md', markdown, '复核后的开放时间'],
    ['HTML', '工坊开放日.html', html, '更新后的参观安排'],
  ]) {
    await writeFile(resolve(output, filename), source);
    const center = await openFile(resolve(output, filename));
    const element =
      format === 'HTML' ? '.fc-markup-workspace iframe' : '.fc-markup-workspace .fc-paper';
    await page.locator(element).waitFor();
    if (format === 'HTML')
      await page.frameLocator(element).getByRole('heading', { name: '泥与火的周末' }).waitFor();
    await capture(format, element, { maxTop: 90 });
    await name(center, '编辑源码').click();
    const text = center.getByRole('textbox', { name: '文件源码' });
    const edit =
      format === 'HTML'
        ? source.replace('参观安排</h2>', marker + '</h2>')
        : source + '\n\n## ' + marker;
    await text.fill(edit);
    await capture(format + '-源码编辑', '.fc-markup-source', { maxTop: 115 });
    await name(center, '预览').click();
    if (format === 'HTML')
      await page.frameLocator(element).getByRole('heading', { name: marker }).waitFor();
    else await center.getByRole('heading', { name: marker }).waitFor();
    const outputName = '已编辑-' + filename;
    await downloadCopy(center, outputName);
    assert.equal(await readFile(resolve(output, outputName), 'utf8'), edit);
    assert.equal(await readFile(resolve(output, filename), 'utf8'), source);
    await name(center, '关闭').click();
    report.formats[format] = {
      source: filename,
      saved: outputName,
      previewed: true,
      roundTripVerified: true,
      originalUnchanged: true,
    };
    console.log(format + ' passed.');
  }
  const pdfSource = resolve(sources, '三节原件选段核对.pdf');
  const pdf = await PDFDocument.load(await readFile(pdfSource));
  assert.ok(pdf.getPageCount() >= 2, pdfSource);
  const center = await openFile(pdfSource);
  await center.locator('.fc-pdf-paper[data-rendered]').waitFor();
  await capture('PDF', '.fc-pdf-paper[data-rendered]');
  const pdfWidth = (await center.locator('.fc-pdf-paper').boundingBox()).width;
  await menu('页面操作');
  await center.getByRole('combobox', { name: '页面缩放' }).selectOption('1.5');
  await center.locator('.fc-pdf-paper[data-rendered*=":1.5:"]').waitFor();
  assert.ok((await center.locator('.fc-pdf-paper').boundingBox()).width >= 1.49 * pdfWidth);
  await center.getByRole('combobox', { name: '页面缩放' }).selectOption('page');
  await center.locator('.fc-pdf-paper[data-rendered*=":page:"]').waitFor();
  await center.getByRole('combobox', { name: '页面缩放' }).selectOption('1');
  await menu('页面操作', false);
  await name(center, '向右旋转页面').click();
  await center.locator('.fc-pdf-paper[data-rendered*="0:90:"]').waitFor();
  await capture('PDF-页面编辑', '.fc-pdf-paper[data-rendered]');
  await menu('页面操作');
  await name(center, '后移一页').click();
  await menu('页面操作', false);
  await downloadCopy(center, '陶艺记录-页面调整.pdf');
  const changed = await PDFDocument.load(await readFile(resolve(output, '陶艺记录-页面调整.pdf')));
  assert.equal(changed.getPageCount(), pdf.getPageCount());
  assert.equal(
    changed.getPage(1).getRotation().angle,
    (pdf.getPage(0).getRotation().angle + 90) % 360,
  );
  assert.equal(changed.getPage(1).ref.toString(), pdf.getPage(0).ref.toString());
  assert.equal(changed.getPage(0).ref.toString(), pdf.getPage(1).ref.toString());
  await name(center, '关闭').click();
  report.formats.PDF = {
    original: '三节原件选段核对.pdf',
    saved: '陶艺记录-页面调整.pdf',
    pages: changed.getPageCount(),
    pageOneMovedToTwo: true,
    rotation: 90,
    originalPageObjectsKept: true,
    fitAndZoom: true,
  };
  assert.deepEqual(report.errors, []);
  assert.equal(report.frames.length, 36);
  await writeFile(resolve(output, 'browser.json'), JSON.stringify(report, null, 2));
  console.log('36 immersive frames and five edit round trips passed.');
} catch (error) {
  if (page) {
    console.error(
      'Visible state:',
      (
        await page
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(-1300),
    );
    console.error('Browser errors:', report.errors);
    console.error(
      'Layout:',
      await page
        .evaluate(() => {
          const shell =
            document.querySelector('.fc-scrim') || document.querySelector('.office-immersive-root');
          return [
            document.documentElement.scrollWidth,
            shell?.scrollWidth,
            ...[...(shell?.querySelectorAll('*') || [])]
              .filter((el) => {
                const r = el.getBoundingClientRect();
                let p = el.parentElement;
                while (p && p !== shell) {
                  if (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(p).overflowX))
                    return false;
                  p = p.parentElement;
                }
                return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1);
              })
              .slice(0, 16)
              .map((el) => [
                el.tagName,
                el.className,
                Math.round(el.getBoundingClientRect().right),
              ]),
          ];
        })
        .catch(() => []),
    );
    await page.screenshot({ path: resolve(output, 'failure.png'), timeout: 3500 }).catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  if (server) await new Promise((done) => server.httpServer.close(done));
  await f?.close();
}
