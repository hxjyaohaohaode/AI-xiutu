import { officeMenu } from './studio-navigation.mjs';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { unzipSync } from 'fflate';
import { readPresentation, writePresentation } from '@ai-xiutu/contracts';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const toLinear = (n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
const fromLinear = (n) => 255 * (n <= 0.0031308 ? 12.92 * n : 1.055 * n ** (1 / 2.4) - 0.055);
export async function photoProof({ f, p, out, origin, route, stored, until, capture, download }) {
  const named = (root, name) => root.getByRole('button', { name, exact: true });
  const original = await sharp(resolve('scripts/qa/fixtures/portrait/smile-headshot.jpg'))
    .resize(320, 320, { fit: 'cover' })
    .removeAlpha()
    .raw()
    .toBuffer();
  const width = 320,
    height = 320;
  const chip = [163, 115, 86],
    views = [];
  for (const [title, gains] of [
    ['参考照片', [1, 1, 1]],
    ['第二机位', [0.72, 0.78, 0.84]],
    ['展板复用', [1.12, 1.07, 1.03]],
  ]) {
    const pixels = Buffer.from(original);
    for (let i = 0; i < pixels.length; i += 3) {
      if (Math.floor(i / 3 / width) > 274) {
        pixels.set(chip, i);
        continue;
      }
      for (let c = 0; c < 3; c++)
        pixels[i + c] = Math.min(
          255,
          Math.round(fromLinear(toLinear(pixels[i + c] / 255) * gains[c])),
        );
    }
    const buf = await sharp(pixels, { raw: { width, height, channels: 3 } })
      .png()
      .toBuffer();
    const r = await p.request.post(origin + '/v1/projects/' + f.projectId + '/assets', {
      headers: { origin },
      multipart: { file: { name: title + '.png', mimeType: 'image/png', buffer: buf } },
    });
    assert.equal(r.status(), 201);
    const { asset } = await r.json();
    views.push({ title, asset, pixels });
  }
  const picture = (item, x) => ({
    id: randomUUID(),
    kind: 'image',
    assetId: item.asset.id,
    alt: item.title,
    x,
    y: 72,
    width: 300,
    height: 300,
    rotation: 0,
  });
  const base = {
    version: 1,
    slides: [
      {
        id: randomUUID(),
        name: '拍摄对照',
        background: '#ffffff',
        elements: [picture(views[0], 70), picture(views[1], 510)],
      },
      { id: randomUUID(), name: '展板', background: '#ffffff', elements: [picture(views[2], 10)] },
    ],
  };
  const made = await f.call('POST', '/v1/projects/' + f.projectId + '/documents', {
    title: '陶艺组照布展',
    body: writePresentation(base),
  });
  assert.equal(made.statusCode, 201, made.body);
  const source = made.json().document;
  const before = new Map(
    await Promise.all(
      views.map(async (v) => [
        v.asset.id,
        hash(await (await p.request.get(origin + '/v1/assets/' + v.asset.id + '/file')).body()),
      ]),
    ),
  );
  await p.goto(route(source.id));
  const editor = p.locator('.presentation-editor');
  await editor.getByLabel('画布图层', { exact: true }).selectOption(base.slides[0].elements[0].id);
  await officeMenu(p, '页面与对象属性');
  await named(editor, '组照匹配').click();
  const modal = p.getByRole('dialog', { name: '组照匹配' });
  const commit = named(modal, '应用到选中照片');
  await until(() => commit.isEnabled(), 'all three photographic measurements');
  await modal.getByText('单张微调', { exact: true }).click();
  await named(modal, '保护取样色').click();
  const pick = named(modal, '选择要保护的颜色').locator('img');
  await pick.waitFor();
  const rect = await pick.boundingBox();
  await pick.click({
    position: {
      x: Math.floor(rect.width * 0.5),
      y: Math.floor(rect.height / 2 + 0.44 * Math.min(rect.height, rect.width)),
    },
  });
  await named(modal, '清除保护色').waitFor();
  await modal.getByText(/应用范围 ·/).click();
  const excluded = modal.getByRole('checkbox', { name: /展板复用/ });
  await excluded.uncheck();
  const sample = async (locator) =>
    locator.evaluate(async (img) => {
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 4 !== 3)];
    });
  const second = modal.locator('figure').nth(1).locator('img');
  const after = await until(async () => {
    if ((await second.count()) !== 1) return null;
    const rgb = await sample(second).catch(() => null);
    if (!rgb || rgb.length !== width * height * 3) return null;
    const i = 3 * (300 * width + 160);
    return chip.every((v, c) => rgb[i + c] === v) && rgb;
  }, 'protected sample in live preview');
  const mae = (a, b) => {
    let total = 0,
      n = 0;
    for (let i = 0; i < width * 270 * 3; i++) {
      if (views[1].pixels[i] < 40 || views[1].pixels[i] > 215) continue;
      total += Math.abs(a[i] - b[i]);
      n++;
    }
    return total / n;
  };
  const beforeError = mae(views[0].pixels, views[1].pixels),
    afterError = mae(views[0].pixels, after);
  assert.ok(afterError < beforeError * 0.68, JSON.stringify({ beforeError, afterError }));
  await capture(p, modal, '组照匹配与取色');
  await commit.click();
  await modal.waitFor({ state: 'hidden' });
  const save = named(p, '保存文档');
  if (await save.isEnabled()) await save.click();
  const saved = await until(async () => {
    const d = await stored(source.title),
      deck = readPresentation(d.body);
    return deck.slides[0].elements[1].edit?.colorMatch && d;
  }, 'placement updates');
  const savedDeck = readPresentation(saved.body),
    grade = savedDeck.slides[0].elements[1].edit.colorMatch;
  assert.deepEqual(grade.protect, chip);
  assert.deepEqual(savedDeck.slides[0].elements[0], base.slides[0].elements[0]);
  assert.deepEqual(savedDeck.slides[1], base.slides[1]);
  await named(editor, '撤销').click();
  if (await save.isEnabled()) await save.click();
  await until(
    async () => !readPresentation((await stored(source.title)).body).slides[0].elements[1].edit,
    'one undo',
  );
  await named(editor, '重做').click();
  if (await save.isEnabled()) await save.click();
  await until(
    async () =>
      !!readPresentation((await stored(source.title)).body).slides[0].elements[1].edit?.colorMatch,
    'one redo',
  );
  await p.reload();
  await editor.waitFor();
  await download(p, 'pptx', '组照匹配的布展演示.pptx');
  const files = unzipSync(await readFile(resolve(out, '组照匹配的布展演示.pptx')));
  const exportMatch = await Promise.all(
    Object.entries(files)
      .filter(([n]) => /^ppt\/media\/.+\.png$/i.test(n))
      .map(async ([, bytes]) => {
        const pixels = await sharp(Buffer.from(bytes)).removeAlpha().raw().toBuffer();
        return pixels.length === after.length && pixels.every((v, i) => v === after[i]);
      }),
  );
  assert.ok(exportMatch.some(Boolean), 'exported photograph must equal the preview at every pixel');
  for (const item of views) {
    const bytes = await (
      await p.request.get(origin + '/v1/assets/' + item.asset.id + '/file')
    ).body();
    assert.equal(hash(bytes), before.get(item.asset.id));
  }
  await writeFile(
    resolve(out, '组照样片署名.txt'),
    'Helen Headshot — Mollieoneal. https://commons.wikimedia.org/wiki/File:Helen_Headshot.jpg\nCC BY-SA 4.0 https://creativecommons.org/licenses/by-sa/4.0/\n本验收样片经过裁切、添加取色条和曝光调整。衍生影像采用相同许可。\n',
  );
  return {
    source: 'Helen Headshot / Mollieoneal, CC BY-SA 4.0',
    placements: 3,
    pages: 2,
    corrected: 1,
    omitted: 1,
    referenceUnchanged: true,
    underlyingAssetsUnchanged: 3,
    greySample: chip,
    grade,
    meanAbsoluteBefore: beforeError,
    meanAbsoluteAfter: afterError,
    successfulUndoRedo: true,
    exportPixelCount: width * height,
  };
}
