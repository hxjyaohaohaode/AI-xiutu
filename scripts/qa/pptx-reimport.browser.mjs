import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, posix } from 'node:path';
import { chromium } from 'playwright';
import { unzipSync, strFromU8 } from 'fflate';
import { readPresentation } from '@ai-xiutu/contracts';
import sharp from 'sharp';

const origin = new URL(process.env.STUDIO_QA_ORIGIN ?? 'http://127.0.0.1:5362');
if (!['127.0.0.1', 'localhost'].includes(origin.hostname)) throw Error('Requires a local preview');
const out = resolve(process.env.STUDIO_QA_OUTPUT ?? 'artifacts/catalog-verification/office-native');
await mkdir(out, { recursive: true });
const account = JSON.parse(
  await readFile(process.env.STUDIO_QA_LOGIN_FILE ?? '.data/integrated-actor.json', 'utf8'),
);
const input = await readFile(resolve(out, '外部已有演示.pptx'));
const title = '外部演示验收-' + Date.now();
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  locale: 'zh-CN',
  acceptDownloads: true,
});
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const frames = [];
async function poll(read) {
  const until = Date.now() + 25000;
  while (Date.now() < until) {
    const v = await read();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 180));
  }
  throw Error('Timed out waiting for the persisted presentation');
}
function nativePhoto(files, n) {
  const owner = 'ppt/slides/slide' + n + '.xml';
  const rels = strFromU8(files['ppt/slides/_rels/slide' + n + '.xml.rels']);
  const pic = strFromU8(files[owner]).match(/<p:pic\b[\s\S]*?<\/p:pic>/)?.[0];
  const rid = pic?.match(/r:embed="([^"]+)"/)?.[1];
  const rel = [...rels.matchAll(/<Relationship\b[^>]+>/g)].find((m) =>
    m[0].includes('Id="' + rid + '"'),
  );
  const target = rel?.[0].match(/Target="([^"]+)"/)?.[1];
  assert.ok(target);
  const name = posix.normalize(posix.join('ppt/slides', target));
  return Buffer.from(files[name]);
}
try {
  await page.goto(new URL('/#/studio', origin).href);
  await page.locator('[data-action="create-work"]').click();
  await page.locator('[data-new-kind="presentation"]').click();
  await page.getByTestId('auth-phone').fill(account.phone);
  await page.locator('input[name="password"]').fill(account.password);
  await page.getByTestId('auth-form').locator('button[type="submit"]').click();
  await page.locator('.presentation-editor').waitFor({ timeout: 30000 });
  const home = (
    await (
      await page.request.put(new URL('/v1/me/draft-project', origin).href, {
        data: {},
        headers: { Origin: origin.origin },
      })
    ).json()
  ).project;
  const fetchDoc = async () => {
    const res = await page.request.get(
      new URL('/v1/projects/' + home.id + '/documents', origin).href,
    );
    assert.equal(res.status(), 200);
    return (await res.json()).documents.find((d) => d.title === title);
  };
  await page.getByRole('button', { name: '打开文件', exact: true }).click();
  const center = page.getByRole('dialog', { name: '文件中心', exact: true });
  await center.locator('input[aria-label="打开文件"]').setInputFiles({
    name: title + '.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: input,
  });
  const image = center.locator('.slide-object img[alt="陶艺原图"]').first();
  await image.waitFor();
  assert.ok(
    await image.evaluate(async (im) => {
      await im.decode();
      return im.naturalWidth > 0 && im.src.startsWith('blob:');
    }),
  );
  await center
    .getByText('保存为演示时，将把 1 张内嵌图片保存到当前项目素材库。', { exact: true })
    .waitFor();
  for (const [w, h] of [
    [1440, 900],
    [820, 1100],
    [390, 844],
    [844, 390],
  ]) {
    await page.setViewportSize({ width: w, height: h });
    await center.getByRole('button', { name: '保存为演示', exact: true }).scrollIntoViewIfNeeded();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1);
    frames.push({ width: w, height: h, overflow });
    await page.screenshot({
      path: resolve(out, '外部演示预览-' + w + '.png'),
      animations: 'disabled',
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await center.getByRole('button', { name: '保存为演示', exact: true }).click();
  await center.waitFor({ state: 'hidden' });
  const first = await poll(fetchDoc);
  const orig = readPresentation(first.body);
  assert.equal(orig.slides.length, 2);
  assert.match(orig.slides[0].notes, /仅供演讲者核对陶艺流程/);
  const pictures = orig.slides.map((s) => s.elements.find((el) => el.kind === 'image'));
  assert.ok(pictures.every(Boolean));
  assert.equal(pictures[0].assetId, pictures[1].assetId);
  assert.equal(pictures[0].rotation, 12);
  assert.equal(pictures[1].rotation, 0);
  assert.notEqual(pictures[0].id, pictures[1].id);
  assert.deepEqual(
    [pictures[0].x, pictures[0].y, pictures[0].width, pictures[0].height],
    [240, 211, 733, 489],
  );
  assert.equal(orig.slides[0].elements.filter((el) => el.kind === 'text').length, 1);
  assert.ok(orig.slides[0].elements.some((el) => el.kind === 'shape'));
  const sourceUrl = new URL('/v1/assets/' + pictures[0].assetId + '/file', origin).href;
  const raw = await (await page.request.get(sourceUrl)).body();
  const editor = page.locator('.presentation-editor').first();
  await editor.getByLabel('画布图层', { exact: true }).selectOption(pictures[0].id);
  await page.getByRole('button', { name: '原位修图', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '原位修图', exact: true });
  await dialog.locator('.placed-photo-preview img').waitFor();
  await dialog.getByRole('button', { name: '增加曝光', exact: true }).click();
  await dialog.getByRole('button', { name: '点修复', exact: true }).click();
  const point = dialog.getByRole('button', { name: '选择照片上的修复点' });
  await point.focus();
  await point.press('Enter');
  await dialog.getByText('修复点 1/16', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: '应用到此处' }).click();
  const saved = await poll(async () => {
    const d = await fetchDoc();
    return (
      d &&
      readPresentation(d.body)?.slides[0].elements.find((el) => el.id === pictures[0].id)?.edit
        ?.healing &&
      d
    );
  });
  const edited = readPresentation(saved.body);
  const changed = edited.slides[0].elements.find((el) => el.id === pictures[0].id);
  assert.deepEqual(edited.slides[1], orig.slides[1]);
  assert.equal(changed.assetId, pictures[1].assetId);
  assert.equal(changed.rotation, 12);
  assert.ok(Buffer.from(raw).equals(await (await page.request.get(sourceUrl)).body()));
  await page.goto(new URL('/#/studio?project=' + home.id + '&document=' + saved.id, origin).href);
  await page.reload();
  await page.locator('.slide-object img[src^="blob:"]').first().waitFor();
  await page.getByRole('combobox', { name: '下载文件', exact: true }).click();
  const nextDownload = page.waitForEvent('download');
  await page.getByRole('option', { name: 'PowerPoint (.pptx)', exact: true }).click();
  const dl = await nextDownload;
  assert.equal(await dl.failure(), null);
  const exportPath = resolve(out, '外部演示原位修图后.pptx');
  await dl.saveAs(exportPath);
  const exported = unzipSync(await readFile(exportPath));
  const [a, b, original] = await Promise.all(
    [nativePhoto(exported, 1), nativePhoto(exported, 2), raw].map((bytes) =>
      sharp(bytes).removeAlpha().raw().toBuffer(),
    ),
  );
  assert.equal(a.length, b.length);
  assert.equal(b.length, original.length);
  let changedPixels = 0,
    largestBaselineDiff = 0;
  for (let i = 0; i < a.length; i += 3) {
    if (Math.max(...[0, 1, 2].map((c) => Math.abs(a[i + c] - b[i + c]))) > 1) changedPixels++;
    largestBaselineDiff = Math.max(
      largestBaselineDiff,
      ...[0, 1, 2].map((c) => Math.abs(b[i + c] - original[i + c])),
    );
  }
  assert.ok(changedPixels > 100);
  assert.ok(largestBaselineDiff <= 2);

  const pictureButton = page
    .locator('.presentation-editor .slide-select-object')
    .filter({ has: page.locator('img[alt="陶艺原图"]') })
    .first();
  await pictureButton.dblclick();
  await dialog.getByRole('button', { name: '构图', exact: true }).click();
  await dialog.getByRole('button', { name: '增加左侧裁剪', exact: true }).click();
  await dialog.getByRole('button', { name: '应用到此处' }).click();
  async function placement(predicate) {
    const save = page.getByRole('button', { name:'保存文档', exact:true });
    if (await save.isEnabled()) await save.click();
    return poll(async () => {
      const doc = await fetchDoc();
      const result = doc && readPresentation(doc.body);
      const pic = result?.slides[0]?.elements.find((el) => el.id === pictures[0].id);
      if (!pic || !predicate(pic)) return;
      assert.deepEqual(result.slides[1], orig.slides[1]);
      for (const key of ['id', 'x', 'y', 'width', 'height', 'rotation'])
        assert.equal(pic[key], pictures[0][key]);
      return pic;
    });
  }
  const cropped = await placement((pic) => pic.edit?.crop?.x === 0.01);
  await pictureButton.focus();
  await pictureButton.press('Enter');
  await dialog.getByRole('button', { name: '点修复', exact: true }).click();
  const keyboardPoint = dialog.getByRole('button', { name: '选择照片上的修复点' });
  await keyboardPoint.focus();
  await keyboardPoint.press('ArrowRight');
  await keyboardPoint.press('Enter');
  await dialog.getByRole('button', { name: '应用到此处' }).click();
  const repaired = await placement((pic) => pic.edit?.healing?.points.length === 2);
  assert.deepEqual(repaired.edit.crop, cropped.edit.crop);
  assert.equal(await editor.getByLabel('画布图层', { exact: true }).inputValue(), pictures[0].id);
  await editor.getByRole('button', { name: '替换图片并保留位置' }).click();
  const keep = editor.getByRole('checkbox', { name: '保留原裁剪与方向' });
  assert.ok(await keep.isChecked());
  for (const [width, height] of [
    [1440, 900],
    [820, 1100],
    [390, 844],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await keep.scrollIntoViewIfNeeded();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth <= 1));
    await page.screenshot({
      path: resolve(out, '替换图片-' + width + '.png'),
      animations: 'disabled',
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await editor
    .getByLabel('上传本地图片', { exact: true })
    .setInputFiles('apps/web/public/about/stories/ginkgo.webp');
  const picker = editor.getByLabel('选择项目图片', { exact: true });
  await poll(() => picker.inputValue());
  await editor.getByRole('button', { name: '替换此图', exact: true }).click();
  const replaced = await placement((pic) => pic.assetId !== pictures[0].assetId);
  assert.deepEqual(replaced.edit.crop, cropped.edit.crop);
  assert.equal(replaced.edit.healing, undefined);
  await editor.getByRole('button', { name: '替换图片并保留位置' }).click();
  await keep.uncheck();
  await picker.selectOption(pictures[0].assetId);
  await editor.getByRole('button', { name: '替换此图', exact: true }).click();
  await placement((pic) => pic.assetId === pictures[0].assetId && !pic.edit);
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(out, 'pptx-import-browser.json'),
    JSON.stringify(
      {
        slides: 2,
        uniqueSourceImages: 1,
        localOnlyPreview: true,
        placementIsolated: true,
        doubleClickRepair: true,
        keyboardRepair: true,
        retainedCropAfterRepair: true,
        replaceWithOrWithoutCrop: true,
        speakerNotes: true,
        sourceUnchanged: true,
        nativeFramesPreserved: true,
        editedPixels: changedPixels,
        unmodifiedMaxChannelDiff: largestBaselineDiff,
        frames,
        errors,
      },
      null,
      2,
    ),
  );
  console.log(
    'Verified file-center preview, scoped save, per-placement repair and independent exported pictures.',
  );
} catch (e) {
  console.error(
    'Stopped at',
    page.url().replace(/[?].*$/, ''),
    await page.getByRole('alert').allTextContents(),
  );
  throw e;
} finally {
  await browser.close();
}
