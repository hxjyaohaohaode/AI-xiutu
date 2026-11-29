import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';
import sharp from 'sharp';
import { readPresentation, writePresentation } from '@ai-xiutu/contracts';
import {
  defaultSheetView,
  emptyProjectSheet,
  pasteProjectCells,
  readProjectSheet,
  setProjectSheetView,
} from '@ai-xiutu/contracts/office-data';
import { collaborationFixture } from '../../apps/api/test/collaboration-fixture.ts';
import { randomUUID } from 'node:crypto';

const db = process.env.TEST_DATABASE_URL;
if (process.env.CI !== 'true' || !db || !new URL(db).pathname.includes('test'))
  throw Error('Disposable database required');
const port = Number(process.env.BROWSER_WEB_PORT ?? 4213),
  origin = 'http://127.0.0.1:' + port;
const out = resolve(process.env.BROWSER_ARTIFACT_DIR ?? 'artifacts/catalog-verification/depth');
await mkdir(out, { recursive: true });
const sizes = [
    [1440, 900],
    [820, 1100],
    [390, 844],
    [844, 390],
  ],
  report = { frames: [], errors: [] };
let f, server, browser, active;
async function until(read, label) {
  const limit = Date.now() + 20000;
  while (Date.now() < limit) {
    const v = await read();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error('Timed out: ' + label);
}
async function capture(p, el, feature) {
  for (const [width, height] of sizes) {
    await p.setViewportSize({ width, height });
    await el.scrollIntoViewIfNeeded();
    const b = await el.boundingBox();
    const excess = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(
      b && b.x >= -1 && b.x + b.width <= width + 1 && excess <= 1,
      JSON.stringify({ feature, width, b, excess }),
    );
    if (feature === '统一新建') {
      const metrics = await el
        .locator('.work-create-grid')
        .first()
        .evaluate((grid) => {
          const rects = Array.from(grid.querySelectorAll('button')).map((b) => {
            const i = b.querySelector('svg').getBoundingClientRect(),
              box = b.getBoundingClientRect();
            return {
              left: i.left - box.left,
              mid: i.top + i.height / 2 - (box.top + box.height / 2),
              height: box.height,
            };
          });
          return {
            alignment: Math.max(...rects.map((r) => Math.abs(r.mid))),
            indent: Math.max(...rects.map((r) => r.left)) - Math.min(...rects.map((r) => r.left)),
            height: Math.min(...rects.map((r) => r.height)),
          };
        });
      assert.ok(
        metrics.alignment <= 1 && metrics.indent <= 1 && metrics.height >= 44,
        JSON.stringify(metrics),
      );
    }
    const file = feature + '-' + width + '.png';
    await p.screenshot({ path: resolve(out, file), animations: 'disabled' });
    report.frames.push({ feature, width, height, overflow: excess, file });
  }
  await p.setViewportSize({ width: 1440, height: 900 });
}
async function save(p) {
  const b = p.getByRole('button', { name: '保存文档', exact: true });
  if (await b.isEnabled()) await b.click();
}
async function source(title, body) {
  const r = await f.call('POST', '/v1/projects/' + f.projectId + '/documents', { title, body });
  assert.equal(r.statusCode, 201);
  return r.json().document;
}
async function stored(title) {
  return (await f.call('GET', '/v1/projects/' + f.projectId + '/documents'))
    .json()
    .documents.find((x) => x.title === title);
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
const named = (root, label) => root.getByRole('button', { name: label, exact: true });
const field = (root, label) => root.getByLabel(label, { exact: true });
try {
  f = await collaborationFixture(db, { origin });
  await f.app.listen({ host: '127.0.0.1', port: 0 });
  process.env.PORT = String(f.app.server.address().port);
  server = await preview({
    configFile: resolve('apps/web/vite.config.ts'),
    preview: { host: '127.0.0.1', port, strictPort: true },
  });
  browser = await chromium.launch();
  const guest = await context();
  await guest.goto(origin + '/#/studio');
  await guest.locator('[data-action="create-work"]').click();
  const create = guest.getByRole('dialog', { name: '新建作品' });
  await create.getByText('个人空间 · 私人草稿', { exact: true }).waitFor();
  assert.equal(await create.locator('.work-create-grid > button:visible').count(), 6);
  await capture(guest, create, '统一新建');
  await named(create, '更多创作工具').press('Enter');
  assert.equal(await create.locator('.work-create-grid > button:visible').count(), 14);
  await named(create, '通话').waitFor();
  report.creation = { primary: 6, expanded: 14, keyboard: true };
  for (const [kind, selector] of [
    ['document', '.ProseMirror'],
    ['sheet', 'textarea[aria-label="A2"]'],
  ]) {
    const fresh = await context('owner');
    await fresh.goto(origin + '/#/studio');
    await named(fresh, '新建作品').first().click();
    await fresh.locator('[data-new-kind="' + kind + '"]').click();
    await until(
      () => fresh.evaluate((s) => document.activeElement?.matches(s), selector),
      kind + ' active input without selecting a project',
    );
    await fresh.keyboard.type(kind === 'document' ? 'Brief' : '12');
    if (kind === 'document')
      await fresh.locator('.ProseMirror').getByText('Brief', { exact: true }).waitFor();
    else assert.equal(await field(fresh, 'A2').inputValue(), '12');
    report.creation[kind + 'Focus'] = true;
    await fresh.context().close();
  }
  const start = await source(
    '动画验收入口',
    writePresentation({
      version: 1,
      slides: [{ id: randomUUID(), name: '草稿', background: '#ffffff', elements: [] }],
    }),
  );
  const p = await context('owner');
  const route = (id) => origin + '/#/studio?project=' + f.projectId + '&document=' + id;
  await p.goto(route(start.id));
  const ed = p.locator('.presentation-editor');
  await ed.waitFor();
  await named(p, '打开文件').filter({ visible: true }).first().click();
  const center = p.getByRole('dialog', { name: '文件中心' });
  await center
    .locator('input[aria-label="打开文件"]')
    .setInputFiles(resolve(out, '桌面原稿动画.pptx'));
  await named(center, '保存为演示').click();
  await center.waitFor({ state: 'hidden' });
  await save(p);
  const imported = await until(() => stored('桌面原稿动画'), 'native import');
  const deck = readPresentation(imported.body),
    first = deck.slides[0],
    title = first.elements.find((o) => o.kind === 'text');
  assert.equal(first.transition, 'black');
  assert.deepEqual(
    first.cues.map((c) => [c.effect, c.start, c.phase, c.delayMs, c.durationMs]),
    [
      ['fade', 'click', 'enter', 250, 800],
      ['appear', 'with', 'enter', 0, 1],
      ['fade', 'after', 'exit', 150, 600],
    ],
  );
  await named(ed, '动画窗格').click();
  const motion = p.getByRole('dialog', { name: '动画窗格' });
  await field(motion, '持续秒数').fill('1.2');
  await field(motion, '持续秒数').press('Tab');
  await motion.locator('ol button').nth(2).click();
  await field(motion, '目标对象').selectOption(title.id);
  await named(motion, '复制效果到对象').click();
  assert.equal(await motion.locator('ol button').count(), 4);
  await named(motion, '提前动画').click();
  await named(motion, '延后动画').click();
  await capture(p, motion, '动画窗格');
  await p.keyboard.press('Escape');
  await motion.waitFor({ state: 'hidden' });
  await ed.getByLabel('画布图层', { exact: true }).selectOption(title.id);
  await ed.locator('.slide-geometry summary').click();
  await field(ed, '锁定位置').check();
  assert.equal(await field(ed, 'X').isDisabled(), true);
  const x = await field(ed, 'X').inputValue();
  const obj = named(ed, title.text);
  await obj.focus();
  await obj.press('ArrowRight');
  assert.equal(await field(ed, 'X').inputValue(), x);
  await field(ed, '幻灯片文字').fill('陶艺开放日 · 演示');
  await named(ed, '跨页复制').click();
  await ed.locator('.slide-page-strip button').nth(1).click();
  await named(ed, '粘贴对象').click();
  await save(p);
  const persisted = await until(async () => {
    const s = readPresentation((await stored(imported.title)).body);
    return s.slides[1].elements.length === 3 && s;
  }, 'cross-page object');
  const copied = persisted.slides[1].elements.at(-1);
  assert.notEqual(copied.id, title.id);
  assert.equal(copied.positionLocked, true);
  assert.equal(persisted.slides[1].cues.filter((c) => c.elementId === copied.id).length, 2);
  assert.equal(persisted.slides[0].cues[0].durationMs, 1200);
  await ed.locator('.slide-page-strip button').first().click();
  await named(ed, '放映').click();
  const show = p.getByRole('dialog', { name: '放映' });
  const target = show.locator('.show-stage [data-play-object="' + title.id + '"]');
  assert.equal(await target.evaluate((n) => getComputedStyle(n).opacity), '0');
  await named(show, '演示者视图').click();
  await show.getByText('仅讲者阅读的开场提示', { exact: true }).waitFor();
  await named(show, '下一步').click();
  await until(() => target.evaluate((n) => getComputedStyle(n).opacity === '1'), 'object appears');
  await until(() => target.evaluate((n) => getComputedStyle(n).opacity === '0'), 'object exits');
  await named(show, '激光笔').click();
  await show.locator('.show-stage').hover();
  await show.locator('.show-pointer').waitFor();
  await capture(p, show, '讲者放映');
  await named(show, '排练计时').click();
  await named(show, '下一步').click();
  await field(show, '跳到幻灯片').selectOption('0');
  await named(show, '保存排练计时').click();
  await p.keyboard.press('Escape');
  await show.waitFor({ state: 'hidden' });
  await save(p);
  await until(
    async () =>
      readPresentation((await stored(imported.title)).body).slides.every((s) => s.advanceMs >= 100),
    'rehearsal saved',
  );
  const strip = ed.locator('.slide-page-strip button');
  await strip.nth(1).click();
  await ed.locator('summary').filter({ hasText: '放映与页面设置' }).click();
  await field(ed, '页面切换').selectOption('push');
  await field(ed, '切换速度').selectOption('fast');
  await field(ed, '停留秒数').fill('7.5');
  await field(ed, '停留秒数').press('Tab');
  await strip.nth(1).dragTo(strip.first());
  await save(p);
  await until(async () => {
    const deck = readPresentation((await stored(imported.title)).body);
    return (
      deck.slides[0].transition === 'push' &&
      deck.slides[1].notes?.includes('仅讲者阅读') &&
      deck.slides[1].cues?.length === 4
    );
  }, 'notes and animation follow reordered slide');
  await strip.first().dragTo(strip.nth(1));
  await save(p);
  await until(
    async () => readPresentation((await stored(imported.title)).body).slides[1].advanceMs === 7500,
    'reordered native deck',
  );
  await p.getByRole('combobox', { name: '下载文件', exact: true }).click();
  const downloading = p.waitForEvent('download');
  await p.getByRole('option').filter({ hasText: '.pptx' }).click();
  await (await downloading).saveAs(resolve(out, '编辑后动画.pptx'));
  report.presentation = {
    sourceEffects: 3,
    exportedEffects: 4,
    editableTiming: true,
    animationBrush: true,
    reorder: true,
    lockedGeometry: true,
    editableText: true,
    crossPage: true,
    playbackObserved: true,
    privateNotes: true,
    pointer: true,
    rehearsal: true,
    dragRetainsNotesAndCues: true,
    secondTransition: 'push',
    secondAdvanceMs: 7500,
  };
  const formDoc = await source('团队报名工作表', emptyProjectSheet(['报名人', '类型', '人数']));
  await p.goto(route(formDoc.id));
  const view = p.getByRole('combobox', { name: '数据视图', exact: true });
  await view.click();
  await p.getByRole('option', { name: '录入表单', exact: true }).click();
  await named(p, '设计录入表单').click();
  const design = p.getByRole('dialog', { name: '设计录入表单' });
  await field(design, '必填').check();
  await field(design, '题目顺序').selectOption('1');
  await field(design, '题型').selectOption('single');
  await field(design, '选项（每行一个）').fill('个人\n团队');
  await field(design, '必填').check();
  await named(design, '上移题目').click();
  await field(design, '题目顺序').selectOption('2');
  await field(design, '题型').selectOption('number');
  await field(design, '最小值').fill('2');
  await field(design, '最大值').fill('8');
  await field(design, '显示条件').selectOption('1');
  await field(design, '前题答案等于').fill('团队');
  await field(design, '必填').check();
  await design.locator('summary').click();
  await field(design, '允许本空间成员提交').check();
  await field(design, '收集上限').fill('3');
  await capture(p, design, '条件表单设计');
  await named(design, '应用表单设计').click();
  await save(p);
  const saved = await until(async () => {
    const d = await stored(formDoc.title);
    return readProjectSheet(d.body)?.view?.form?.collecting && d;
  }, 'form setup');
  const reader = await context('viewer');
  await reader.goto(route(saved.id));
  const entry = reader.locator('.sheet-entry');
  await field(entry, '类型').selectOption('个人');
  assert.equal(await field(entry, '人数').count(), 0);
  await field(entry, '类型').selectOption('团队');
  await field(entry, '报名人').fill('=普通文字');
  await field(entry, '人数').fill('9');
  await named(entry, '提交回答').click();
  await entry.getByText(/回答超出允许范围/).waitFor();
  await field(entry, '人数').fill('4');
  await named(entry, '提交回答').click();
  await entry.getByText('记录已写入工作表。').waitFor();
  const response = readProjectSheet((await stored(formDoc.title)).body);
  assert.deepEqual(response.table.rows[0], ['=普通文字', '团队', '4']);
  assert.equal(response.table.formulas?.A2, undefined);
  await reader.reload();
  await entry.waitFor();
  assert.equal(await named(reader, '设计录入表单').count(), 0);
  report.form = {
    mappedOrder: [1, 0, 2],
    conditional: true,
    bounds: true,
    viewerSubmitted: true,
    formulaLiteral: true,
    readAfterReload: true,
    designRestricted: true,
  };
  const scheduleSheet = readProjectSheet(emptyProjectSheet(['任务', '开始', '结束', '前置任务']));
  const scheduled = readProjectSheet(
    pasteProjectCells(
      scheduleSheet,
      1,
      0,
      '制作\t2026-11-29\t2026-12-01\t\n布展\t2026-12-02\t2026-12-04\t制作\n重叠\t2026-12-01\t2026-12-02\t布展\n缺失\t2026-12-03\t2026-12-03\t无此项\n循环甲\t2026-12-03\t2026-12-04\t循环乙\n循环乙\t2026-12-05\t2026-12-06\t循环甲'.replaceAll(
        '\\t',
        '\t',
      ),
    ),
  );
  const ganttDoc = await source(
    '布展甘特表',
    setProjectSheetView(scheduled, {
      ...defaultSheetView,
      mode: 'gantt',
      taskColumn: 0,
      startColumn: 1,
      endColumn: 2,
      dependencyColumn: 3,
    }),
  );
  await p.goto(route(ganttDoc.id));
  const gantt = p.getByRole('region', { name: '甘特视图', exact: true });
  await gantt.waitFor();
  await gantt.getByRole('button', { name: /^布展.*3 天/ }).click();
  await gantt.locator('.gantt-focus').getByRole('button', { name: '制作', exact: true }).click();
  await gantt.locator('.gantt-focus strong').filter({ hasText: '制作' }).waitFor();
  await gantt.getByRole('button', { name: /^重叠/ }).click();
  await gantt.getByText('开始日早于前置任务完成后的首日', { exact: true }).waitFor();
  await gantt.getByRole('button', { name: /^缺失/ }).click();
  await gantt.getByText('前置任务无法唯一定位', { exact: true }).waitFor();
  await gantt.getByRole('button', { name: /^循环甲/ }).click();
  await gantt.getByText('循环依赖', { exact: true }).waitFor();
  await capture(p, gantt, '工期依赖');
  await named(gantt, '定位源记录').click();
  assert.equal(await field(p, 'B6').inputValue(), '2026-12-03');
  report.gantt = {
    inclusiveDays: true,
    dependencyNavigation: true,
    overlap: true,
    missing: true,
    cycle: true,
    sourceCell: 'B6',
  };
  await reader.goto(route(ganttDoc.id));
  await reader.locator('.sheet-personal summary').click();
  await named(reader, '个人筛选视图').click();
  const readerMode = reader.getByRole('combobox', { name: '数据视图', exact: true });
  await readerMode.click();
  await reader.getByRole('option', { name: '记录列表', exact: true }).click();
  await field(reader, '筛选记录').fill('布展');
  await named(reader, '保存我的视图').click();
  await reader.getByText('个人视图已保存', { exact: true }).waitFor();
  assert.equal(readProjectSheet((await stored(ganttDoc.title)).body).view.query, '');
  assert.equal(
    (
      await f.call('GET', '/v1/documents/' + ganttDoc.id + '/my-sheet-view', undefined, 'owner')
    ).json().view,
    null,
  );
  await reader.reload();
  await reader.locator('.sheet-personal summary').click();
  await named(reader, '个人筛选视图').click();
  await until(
    () =>
      field(reader, '筛选记录')
        .inputValue()
        .then((v) => v === '布展'),
    'personal view restored',
  );
  await named(reader, '公共视图').click();
  await reader.getByRole('region', { name: '甘特视图', exact: true }).waitFor();
  report.personalView = {
    viewerSaved: true,
    restoredAfterReload: true,
    publicUntouched: true,
    ownerIsolated: true,
  };
  const photoDoc = await source(
    '照片诊断海报',
    writePresentation({
      version: 1,
      canvas: 'portrait',
      slides: [{ id: randomUUID(), name: '取样', background: '#ffffff', elements: [] }],
    }),
  );
  active = p;
  await save(p);
  await until(
    async () => readProjectSheet((await stored(ganttDoc.title)).body)?.view?.mode === 'grid',
    'return to source grid saved',
  );
  await p.goto(route(photoDoc.id));
  await named(ed, '项目图片').click();
  const width = 320,
    height = 180,
    data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      data.set(
        x < 40 ? [0, 27, 34, 255] : x > 274 ? [238, 255, 210, 255] : [136, 121, 113, 255],
        (y * width + x) * 4,
      );
  const samplePng = await sharp(data, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
  await field(ed, '上传本地图片').setInputFiles({
    name: '色卡.png',
    mimeType: 'image/png',
    buffer: samplePng,
  });
  await until(() => field(ed, '选择项目图片').inputValue(), 'upload');
  await named(ed, '插入').click();
  await named(ed, '原位修图').click();
  const photo = p.getByRole('dialog', { name: '原位修图' });
  await named(photo, '高光阴影溢出警告').click();
  await until(
    () =>
      photo
        .locator('.photo-proof output')
        .textContent()
        .then((v) => v.includes('7200') && v.includes('8100')),
    'channel clipping counts',
  );
  await capture(p, photo, '排版照片色阶');
  await named(photo, '色彩').click();
  await named(photo, '中性取样').click();
  const pick = named(photo, '选择中性取样点');
  await pick.waitFor();
  await until(
    () => pick.locator('img').evaluate((i) => i.complete && i.naturalWidth > 0),
    'sample picture',
  );
  await until(() => pick.isEnabled(), 'neutral sample available');
  await pick.focus();
  await pick.press('Enter');
  await photo.getByText('RGB 136 · 121 · 113', { exact: true }).waitFor();
  const edited = await until(
    () =>
      photo.locator('.photo-proof img').evaluateAll(async (items) => {
        if (!items.length) return null;
        const image = items[0];
        await image.decode();
        const c = document.createElement('canvas');
        c.width = image.naturalWidth;
        c.height = image.naturalHeight;
        const ctx = c.getContext('2d');
        ctx.drawImage(image, 0, 0);
        const rgb = [...ctx.getImageData(c.width >> 1, c.height >> 1, 1, 1).data].slice(0, 3);
        return Math.max(...rgb) - Math.min(...rgb) <= 1 ? rgb : null;
      }),
    'neutral rendered patch',
  );
  await named(photo, '应用到此处').click();
  await save(p);
  const savedPhoto = await until(
    async () => readPresentation((await stored(photoDoc.title)).body)?.slides[0].elements[0]?.edit,
    'saved photo',
  );
  assert.deepEqual(savedPhoto.neutralReference, [136, 121, 113]);
  assert.ok(savedPhoto.temperature < 0);
  report.photo = {
    sample: savedPhoto.neutralReference,
    rendered: edited,
    temperature: savedPhoto.temperature,
    tint: savedPhoto.tint,
    shadowPixels: 7200,
    highlightPixels: 8100,
  };
  await named(p, '打开文件').filter({ visible: true }).first().click();
  const library = p.getByRole('dialog', { name: '文件中心' });
  await field(library, '打开文件').setInputFiles(resolve(out, '陶艺观察讲义.docx'));
  await library.getByText('保存或追加时，将把 1 张内嵌图片保存到当前项目素材库。').waitFor();
  await named(library, '保存为项目文档').click();
  await library.waitFor({ state: 'hidden' });
  const handout = await until(() => stored('陶艺观察讲义'), 'two-section illustrated handout');
  await named(p, '制作汇报演示').click();
  const review = p.getByRole('dialog', { name: '审阅演示提纲' });
  const pageChoice = field(review, '提纲页面'),
    pageTitle = field(review, '本页标题'),
    notes = field(review, '演讲者备注');
  await pageChoice.waitFor();
  assert.equal(await pageChoice.locator('option').count(), 2);
  assert.equal(await pageTitle.inputValue(), '观察器形');
  assert.ok((await notes.inputValue()).includes('沿器口比较曲线'));
  await pageChoice.selectOption('1');
  await review.locator('summary').click();
  assert.ok((await review.locator('details').innerText()).includes('在相同光线下记录釉色变化。'));
  await pageTitle.fill('记录釉色');
  await notes.fill('先请同学描述观察结果。');
  await field(review, '演示配色').selectOption('dark');
  await capture(p, review, '讲义提纲');
  await named(review, '生成幻灯片').click();
  const handoutDeck = await until(
    () => stored('陶艺观察讲义 · 汇报演示'),
    'reviewed lecture saved',
  );
  const material = readPresentation(handoutDeck.body);
  assert.deepEqual(material.source, { documentId: handout.id, version: handout.version });
  assert.deepEqual(
    material.slides.map((s) => s.name),
    ['观察器形', '记录釉色'],
  );
  assert.equal(material.slides[0].elements.filter((e) => e.kind === 'image').length, 1);
  assert.ok(material.slides[0].notes.includes('沿器口比较曲线'));
  assert.equal(material.slides[1].notes, '先请同学描述观察结果。');
  assert.ok(material.slides.every((s) => s.background === '#172A32'));
  assert.equal((await stored(handout.title)).body, handout.body);
  await named(p, '放映').click();
  const lecture = p.getByRole('dialog', { name: '放映' });
  await named(lecture, '演示者视图').click();
  await named(lecture, '下一步').click();
  await lecture
    .locator('.show-notes')
    .getByText('先请同学描述观察结果。', { exact: true })
    .waitFor();
  await p.keyboard.press('Escape');
  await lecture.waitFor({ state: 'hidden' });
  await p.getByRole('combobox', { name: '下载文件', exact: true }).click();
  const handoutFile = p.waitForEvent('download');
  await p.getByRole('option').filter({ hasText: '.pptx' }).click();
  await (await handoutFile).saveAs(resolve(out, '讲义转成的演示.pptx'));
  const changing = await source('讲义版本校验', '## 原文\n这是第一版。');
  await p.goto(route(changing.id));
  await named(p, '制作汇报演示').click();
  const change = await f.call('PATCH', '/v1/documents/' + changing.id, {
    title: changing.title,
    body: '## 修改过的章节\n这是第二版。',
    expectedVersion: changing.version,
  });
  assert.equal(change.statusCode, 200);
  await named(review, '生成幻灯片').click();
  await p.getByText('讲义状态已变化，请读取最新版本后重新审阅。', { exact: true }).waitFor();
  assert.equal(await stored(changing.title + ' · 汇报演示'), undefined);
  report.handout = {
    wordSections: 2,
    nativePicture: true,
    sourceVersion: handout.version,
    onlySelectedTitleChanged: true,
    notesFromSource: true,
    editedNotes: true,
    show: true,
    staleRejected: true,
  };
  assert.deepEqual(report.errors, []);
  await writeFile(resolve(out, 'browser.json'), JSON.stringify(report, null, 2));
  console.log(
    'Verified creation, editable slide timing, Word outline conversion, member forms, private views, Gantt dependencies and photograph proofing.',
    report.frames.length + ' frames',
  );
} catch (e) {
  if (active) await active.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {});
  throw e;
} finally {
  await browser?.close();
  if (server) await new Promise((r) => server.httpServer.close(r));
  await f?.close();
}
