import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { unzipSync, strFromU8 } from 'fflate';
import { readPresentation } from '@ai-xiutu/contracts';

const origin = new URL(process.env.STUDIO_QA_ORIGIN ?? 'http://127.0.0.1:5359');
if (origin.hostname !== '127.0.0.1' && origin.hostname !== 'localhost')
  throw Error('Use a dedicated local preview');
const account = JSON.parse(
  await readFile(process.env.STUDIO_QA_LOGIN_FILE ?? '.data/integrated-actor.json', 'utf8'),
);
const out = resolve(process.env.STUDIO_QA_OUTPUT ?? 'artifacts/integrated-creation');
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  locale: 'zh-CN',
  acceptDownloads: true,
});
const api = page.request;
const report = { steps: [], screens: [], errors: [] };
const title =
  '陶艺开放日 · 招募海报 ' + new Date().toISOString().split('T')[1].slice(0, 8).replaceAll(':', '');
const button = (name) => page.getByRole('button', { name, exact: true });
const get = async (path) => {
  const r = await api.get(new URL(path, origin).href);
  assert.ok(r.ok(), String(r.status()) + ' ' + path);
  return r.json();
};
async function until(fn, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw Error('Expected saved editor state');
}
async function capture(key, sel) {
  for (const [width, height] of [
    [1440, 900],
    [820, 1100],
    [390, 844],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await page.locator(sel).first().scrollIntoViewIfNeeded();
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1, key + ' overflow ' + overflow + ' at ' + width);
    await page.screenshot({
      path: resolve(out, key + '-' + width + '.png'),
      animations: 'disabled',
    });
    report.screens.push({ key, width, height, overflow });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
async function download(combobox, option, filename) {
  await page.getByRole('combobox', { name: combobox, exact: true }).click();
  const promise = page.waitForEvent('download', { timeout: 35000 });
  await page.getByRole('option', { name: option, exact: true }).click();
  const dl = await promise;
  assert.equal(await dl.failure(), null);
  const path = resolve(out, filename);
  await dl.saveAs(path);
  return readFile(path);
}
page.on('pageerror', (e) => report.errors.push(e.message));
try {
  await page.goto(new URL('/#/studio', origin).href);
  await page.locator('[data-action="create-work"]').click();
  await capture('create', '[data-new-kind="poster"]');
  await page.locator('[data-new-kind="poster"]').click();
  await page.getByTestId('auth-phone').fill(account.phone);
  await page.locator('input[name="password"]').fill(account.password);
  await page.getByTestId('auth-form').locator('button[type="submit"]').click();
  const editor = page.locator('.presentation-editor');
  await editor.waitFor({ timeout: 30000 });
  report.steps.push('Guest creation resumes in a portrait canvas after sign-in.');
  const home = (
    await (
      await api.put(new URL('/v1/me/draft-project', origin).href, {
        data: {},
        headers: { Origin: origin.origin },
      })
    ).json()
  ).project;
  assert.ok(home?.id);
  await page.getByRole('textbox', { name: '文档标题', exact: true }).fill(title);
  await editor.locator('summary').filter({hasText: '放映与页面设置'}).click();
  await editor.getByLabel('演讲者备注', { exact: true }).fill('PRIVATE NOTE for export checks');
  await editor.getByLabel('页面名称', { exact: true }).fill('陶艺招募');
  await button('项目图片').click();
  const upload = editor.getByLabel('上传本地图片', { exact: true });
  await until(() => upload.isEnabled());
  await upload.setInputFiles('apps/web/public/about/stories/ceramics-original.webp');
  const options = page.locator('.document-new-options');
  await options.locator('summary').click();
  assert.equal(await page.getByRole('button', {name:'导入表格',exact:true}).count(),1);
  await options.locator('summary').click();
  const picker = editor.getByLabel('选择项目图片', { exact: true });
  await until(() => picker.inputValue());
  await editor.getByRole('button', { name: '插入', exact: true }).click();
  await button('原位修图').click();
  const modal = page.getByRole('dialog', { name: '原位修图' });
  await modal.locator('.placed-photo-preview img').waitFor({ timeout: 25000 });
  await modal.getByRole('button', { name: '增加曝光', exact: true }).click();
  await modal.getByRole('button', { name: '点修复', exact: true }).click();
  const point = modal.getByRole('button', { name: '选择照片上的修复点' });
  await point.waitFor();
  await point.focus();
  await point.press('ArrowLeft');
  await point.press('Enter');
  await modal.getByText('修复点 1/16', {exact:true}).waitFor();
  await modal.getByRole('button', {name:'撤销上一处修复'}).click();
  await modal.getByText('修复点 0/16', {exact:true}).waitFor();
  await point.scrollIntoViewIfNeeded();
  const repairImage = point.locator('img');
  await until(() => repairImage.evaluate(el => el.complete && el.naturalWidth && el.getBoundingClientRect().width>40));
  const pictureBox = await repairImage.boundingBox();
  await page.mouse.click(pictureBox.x+pictureBox.width*.54,pictureBox.y+pictureBox.height*.48);
  await modal.getByText('修复点 1/16', {exact:true}).waitFor();
  await capture('placement-repair', '.placed-photo-preview');
  await modal.getByRole('button', {name:'光线',exact:true}).click();
  await modal.getByRole('button', { name: '应用到此处' }).click();
  const doc = await until(async () => {
    const r = await get('/v1/projects/' + home.id + '/documents');
    const d = r.documents.find((d) => d.title === title);
    return (
      d &&
      readPresentation(d.body)?.slides[0]?.elements.some(
        (el) => el.kind === 'image' && el.edit?.exposure > 0 && el.edit?.healing?.points.length===1,
      ) &&
      d
    );
  }, 30000);
  const deck = readPresentation(doc.body);
  const storedPoint=deck.slides[0].elements.find(el=>el.kind==='image')?.edit?.healing?.points[0];
  assert.ok(storedPoint && Math.abs(storedPoint.x-.54)<.01 && Math.abs(storedPoint.y-.48)<.01, 'The selected image coordinates must survive save and reload: '+JSON.stringify(storedPoint));
  assert.equal(deck.canvas, 'portrait');
  assert.ok(deck.slides[0].notes);
  report.steps.push(
    'Original photograph uploaded. Spot repair was added, undone and reapplied at source coordinates. Exposure and the repair were persisted in an immutable document revision.',
  );
  await capture('poster', '.slide-canvas');
  const png = await download('下载当前页', 'PNG', '陶艺海报.png');
  const meta = await sharp(png).metadata();
  assert.equal(meta.width, 1600);
  assert.equal(meta.height, 2000);
  const svg = await download('下载当前页', 'SVG', '陶艺海报.svg');
  assert.ok(svg.includes('data:image/png;base64,'));
  const pptx = unzipSync(await download('下载文件', 'PowerPoint (.pptx)', '陶艺海报.pptx'));
  assert.match(strFromU8(pptx['ppt/notesSlides/notesSlide1.xml']), /PRIVATE NOTE/);
  const image =
    pptx[Object.keys(pptx).find((k) => /^ppt\/media\/.*\.png$/.test(k) && pptx[k].length > 500)];
  const embedded = Buffer.from(svg.toString().match(/data:image\/png;base64,([^"]+)/)[1], 'base64');
  const [r1, r2] = await Promise.all([
    sharp(image).ensureAlpha().raw().toBuffer(),
    sharp(embedded).ensureAlpha().raw().toBuffer(),
  ]);
  assert.ok(r1.equals(r2), 'PNG inside SVG and PPTX must contain identical edited pixels');
  const pdf = await download('下载文件', '演示图像 PDF (.pdf)', '陶艺海报.pdf');
  assert.match(pdf.subarray(0, 8).toString(), /%PDF-1.4/);
  const html = await download('下载文件', '独立网页 (.html)', '陶艺海报.html');
  assert.ok(html.includes('data:image/png;base64,'));
  assert.ok(!html.includes('PRIVATE NOTE'));
  report.steps.push(
    'PNG, self-contained SVG, PPTX, PDF and standalone HTML downloaded. PPTX and SVG embedded pixels match.',
  );
  await page.goto(new URL('/#/studio?project=' + home.id + '&document=' + doc.id, origin).href);
  await page.reload();
  await page
    .locator('.presentation-editor .slide-object img[src^="blob:"]')
    .first()
    .waitFor({ timeout: 25000 });
  assert.equal(
    await page.getByRole('textbox', { name: '文档标题', exact: true }).inputValue(),
    title,
  );
  const reopened = (await get('/v1/documents/' + doc.id + '/versions/' + doc.version)).document;
  assert.equal(reopened.body, doc.body);
  report.steps.push(
    'Reopened the saved poster in the browser and checked the immutable document revision.',
  );
  assert.deepEqual(report.errors, []);
  await writeFile(resolve(out, 'browser-results.json'), JSON.stringify(report, null, 2));
  console.log('Browser acceptance passed', report.steps.length, report.screens.length);
} catch (error) {
  await page.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {});
  await writeFile(
    resolve(out, 'browser-errors.json'),
    JSON.stringify(
      {
        steps: report.steps,
        pageErrors: report.errors,
        visible: await page.locator('[role=alert]').allTextContents(),
      },
      null,
      2,
    ),
  );
  throw error;
} finally {
  await browser.close();
}
