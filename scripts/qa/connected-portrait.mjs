import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { createRecipeV4, renderEditorRecipe, renderEditorRecipeTiled } from '@ai-xiutu/editor';
import {
  applyPortraitValues,
  portraitToolAvailability,
  validatePortraitAnalysis,
  portraitValues,
  PORTRAIT_TOOLS,
  OBSERVED_PORTRAIT_ANALYSIS,
} from '@ai-xiutu/portrait';
const out = resolve(process.argv[2] ?? 'artifacts/catalog-verification/connected');
const names = [
  'leftEyeSize',
  'rightEyeSize',
  'eyeLevel',
  'innerCanthus',
  'outerCanthus',
  'faceLength',
  'chinWidth',
  'foreheadWidth',
  'cheekVolume',
  'lipPosition',
  'browSpacing',
  'browArch',
];
const cases = [
  'smile-headshot',
  'smile-freckles',
  'smile-fringe',
  'group-distance',
  'profile-curls',
  'low-phone-light',
  'smile-studio',
  'profile-pedro',
];
const proof = { tools: {}, scenes: {}, sideChecks: [] };
const count = (a, b, x0 = 0, y0 = 0, x1 = a.width, y1 = a.height) => {
  let pixels = 0,
    absolute = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * a.width + x) * 4;
      const d =
        Math.abs(a.data[i] - b.data[i]) +
        Math.abs(a.data[i + 1] - b.data[i + 1]) +
        Math.abs(a.data[i + 2] - b.data[i + 2]);
      assert.equal(a.data[i + 3], b.data[i + 3]);
      if (d) pixels++;
      absolute += d;
    }
  return { pixels, absolute };
};
function bounds(points, frame, padding = 0) {
  const xs = points.map((p) => p.x * frame.width),
    ys = points.map((p) => p.y * frame.height);
  return [
    Math.max(0, Math.floor(Math.min(...xs) - padding)),
    Math.max(0, Math.floor(Math.min(...ys) - padding)),
    Math.min(frame.width, Math.ceil(Math.max(...xs) + padding)),
    Math.min(frame.height, Math.ceil(Math.max(...ys) + padding)),
  ];
}
function checkDirection(recipe, id, sign, face, frame) {
  const anchors = recipe.warp.strokes
    .flatMap((s) => s.anchors ?? [])
    .filter((a) => a.mode !== 'pin');
  assert.ok(anchors.length);
  const center = (pts) => ({
    x: pts.reduce((n, p) => n + p.x, 0) / pts.length,
    y: pts.reduce((n, p) => n + p.y, 0) / pts.length,
  });
  const left = center(face.contours.leftEye),
    right = center(face.contours.rightEye),
    mouth = center(face.contours.lips);
  const dx = (right.x - left.x) * frame.width,
    dy = (right.y - left.y) * frame.height,
    span = Math.hypot(dx, dy),
    ux = dx / span,
    uy = dy / span;
  const midpoint = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
  const local = (a, b) => {
    const x = (a.x - b.x) * frame.width,
      y = (a.y - b.y) * frame.height;
    return [x * ux + y * uy, -x * uy + y * ux];
  };
  const down = Math.sign(local(mouth, midpoint)[1]);
  for (const a of anchors) {
    const [h, v] = local(a.to, a.from).map((n) => n * a.strength);
    const [hx, vy] = local(a.from, midpoint);
    if (id === 'leftEyeSize' || id === 'rightEyeSize') {
      assert.equal(anchors.length, 1);
      assert.equal(a.mode, 'affine');
      assert.equal(Math.sign(a.affine.scaleX - 1), sign);
      assert.equal(Math.sign(a.affine.scaleY - 1), sign);
      const wanted = id === 'leftEyeSize' ? left : right;
      assert.ok(Math.hypot(...local(a.from, wanted)) < 0.01);
    } else if (['eyeLevel', 'lipPosition', 'browArch'].includes(id)) {
      assert.equal(Math.sign(v * down), -sign, id);
    } else if (id === 'faceLength') {
      assert.equal(Math.sign(v * vy), sign, id);
    } else if (id === 'cheekVolume') {
      assert.equal(a.mode, 'bulge');
      assert.equal(Math.sign(a.strength), sign);
    } else {
      assert.equal(Math.sign(h * hx), id === 'innerCanthus' ? -sign : sign, id);
    }
  }
}
for (const scene of cases) {
  const dir = resolve(out, 'portrait', scene),
    analysis = validatePortraitAnalysis(
      JSON.parse(await readFile(resolve(dir, 'analysis.json'), 'utf8')),
    );
  const { data, info } = await sharp(resolve(dir, 'original.png'))
    .resize({ width: 760, height: 760, fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const image = { width: info.width, height: info.height, data: new Uint8ClampedArray(data) };
  const faces = analysis.targets
    .filter((t) => t.kind === 'face')
    .sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height);
  const face = faces[0];
  if (!face) {
    proof.scenes[scene] = { faces: 0 };
    continue;
  }
  if (scene === 'smile-headshot') {
    const old = validatePortraitAnalysis({
      ...analysis,
      algorithmVersion: OBSERVED_PORTRAIT_ANALYSIS,
    });
    assert.ok(
      portraitToolAvailability(old, face.id)
        .filter((t) => names.includes(t.id))
        .every((t) => !t.available),
    );
    const occluded = validatePortraitAnalysis({
      ...analysis,
      targets: analysis.targets.map((t) =>
        t.id === face.id ? { ...t, visibleParts: { ...t.visibleParts, leftEye: false } } : t,
      ),
    });
    assert.equal(
      portraitToolAvailability(occluded, face.id).find((t) => t.id === 'leftEyeSize').available,
      false,
    );
    assert.throws(() =>
      applyPortraitValues(createRecipeV4(), occluded, face.id, { leftEyeSize: 60 }),
    );
    proof.visibilityGates = { hiddenLeftEye: true, olderAnalysis: true };
    const available = portraitToolAvailability(analysis, face.id)
      .filter((x) => x.available)
      .map((x) => x.id);
    const mixed = Object.fromEntries(
      available
        .filter((id) => PORTRAIT_TOOLS.find((t) => t.id === id).group !== 'makeup')
        .map((id) => [id, 18]),
    );
    const fullRecipe = applyPortraitValues(createRecipeV4(), analysis, face.id, mixed);
    assert.ok(Object.keys(mixed).length > 54);
    assert.deepEqual(portraitValues(fullRecipe, face.id), mixed);
    const saved = JSON.stringify(fullRecipe);
    assert.throws(
      () =>
        applyPortraitValues(
          fullRecipe,
          analysis,
          face.id,
          Object.fromEntries(available.map((id) => [id, 18])),
        ),
      /蒙版容量/,
    );
    assert.equal(JSON.stringify(fullRecipe), saved);
    const reloaded = applyPortraitValues(JSON.parse(saved), analysis, face.id, {
      ...mixed,
      chinWidth: 27,
    });
    assert.deepEqual(portraitValues(reloaded, face.id), { ...mixed, chinWidth: 27 });
    proof.stackedValues = {
      controls: Object.keys(mixed).length,
      restored: true,
      overBudgetAtomic: true,
    };
    const joint = renderEditorRecipe(
      image,
      applyPortraitValues(createRecipeV4(), analysis, face.id, { eyeSize: 65 }),
    );
    proof.bothEyes = Object.fromEntries(
      ['leftEye', 'rightEye'].map((k) => [
        k,
        count(image, joint, ...bounds(face.contours[k], image, 1)).pixels,
      ]),
    );
    assert.ok(Object.values(proof.bothEyes).every((n) => n > 0));
  }
  const enabled = portraitToolAvailability(analysis, face.id)
      .filter((t) => t.available)
      .map((t) => t.id),
    checked = [];
  for (const id of names.filter((k) => enabled.includes(k))) {
    const base = createRecipeV4();
    const run = (v) => {
      const recipe = applyPortraitValues(base, analysis, face.id, { [id]: v });
      assert.equal(portraitValues(recipe, face.id)[id] ?? 0, v);
      return { recipe, image: renderEditorRecipe(image, recipe) };
    };
    const plus = run(65),
      minus = run(-65),
      p = count(image, plus.image),
      m = count(image, minus.image);
    assert.ok(
      p.pixels > 0 && m.pixels > 0,
      scene + ' ' + id + ' registered without visible movement',
    );
    assert.ok(count(plus.image, minus.image).pixels > 0);
    const neutral = applyPortraitValues(plus.recipe, analysis, face.id, { [id]: 0 });
    assert.deepEqual(renderEditorRecipe(image, neutral).data, image.data);
    checkDirection(plus.recipe, id, 1, face, analysis.frame);
    checkDirection(minus.recipe, id, -1, face, analysis.frame);
    const row = {
      scene,
      positivePixels: p.pixels,
      negativePixels: m.pixels,
      directionsVerified: true,
    };
    (proof.tools[id] ??= []).push(row);
    checked.push(id);
    if (scene === 'smile-headshot' && ['leftEyeSize', 'rightEyeSize'].includes(id)) {
      const [own, peer] = id === 'leftEyeSize' ? ['leftEye', 'rightEye'] : ['rightEye', 'leftEye'];
      const ownRect = bounds(face.contours[own], image, 1),
        otherRect = bounds(face.contours[peer], image, 1);
      const ownPixels = count(image, plus.image, ...ownRect).pixels,
        peerPixels = count(image, plus.image, ...otherRect).pixels;
      assert.ok(ownPixels > 0);
      assert.equal(peerPixels, 0);
      assert.deepEqual(
        renderEditorRecipeTiled(image, plus.recipe, { tileSize: 83 }).data,
        plus.image.data,
      );
      const mild = run(25);
      assert.ok(
        count(image, mild.image, ...ownRect).absolute <
          count(image, plus.image, ...ownRect).absolute,
      );
      proof.sideChecks.push({ id, ownPixels, peerPixels, strengths: [0, 25, 65], tileSize: 83 });
      const area = bounds([...face.contours.leftEye, ...face.contours.rightEye], image, 14);
      const [left, top, right, bottom] = area;
      const crop = { left, top, width: right - left, height: bottom - top };
      const thumbs = await Promise.all(
        [image, mild.image, plus.image].map((r) =>
          sharp(Buffer.from(r.data), { raw: { width: r.width, height: r.height, channels: 4 } })
            .extract(crop)
            .resize({ width: 330 })
            .png()
            .toBuffer(),
        ),
      );
      const height = (await sharp(thumbs[0]).metadata()).height;
      await sharp({ create: { width: 994, height, channels: 3, background: '#eeeeee' } })
        .composite(thumbs.map((input, i) => ({ input, left: i * 332, top: 0 })))
        .png()
        .toFile(resolve(out, id === 'leftEyeSize' ? '左眼实拍0_25_65.png' : '右眼实拍0_25_65.png'));
    }
  }
  proof.scenes[scene] = { faces: faces.length, tools: checked };
}
assert.equal(proof.sideChecks.length, 2);
for (const id of names) assert.ok(proof.tools[id]?.length, id + ' has no verified enabled scene');
proof.catalog = PORTRAIT_TOOLS.length;
await writeFile(resolve(out, '人像局部精修.json'), JSON.stringify(proof, null, 2));
console.log(names.length, 'actual facial edits measured across', cases.length, 'photographs.');
