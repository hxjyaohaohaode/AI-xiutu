import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import {
  TOOLS,
  V2_TOOLS,
  V3_TOOLS,
  createRecipeV4,
  setEditorParameter,
  renderEditorRecipe,
  renderEditorRecipeTiled,
} from '@ai-xiutu/editor';

const out = resolve(process.env.PHOTO_QA_DIR ?? 'artifacts/catalog-verification/color');
await mkdir(out, { recursive: true });
const photos = ['ceramics-original', 'pool', 'tulip', 'shore'];
const adjustments = {
  exposure: 10,
  contrast: 11,
  highlights: 12,
  shadows: 13,
  whites: 14,
  blacks: 15,
  temperature: 16,
  tint: 17,
  saturation: 18,
  vibrance: 19,
  sharpness: 41,
};
const controls = new Map(
  [...TOOLS.map((t) => ({ ...t, path: 'adjustments.' + t.id })), ...V2_TOOLS, ...V3_TOOLS].map(
    (t) => [t.path, t],
  ),
);
const paths = [
  ...Object.entries(adjustments).map(([k, id]) => ['adjustments.' + k, id]),
  ...['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'].flatMap((c) =>
    ['hue', 'saturation', 'lightness'].map((k) => ['hsl.' + c + '.' + k, 25]),
  ),
  ['detail.clarity', 42],
  ['optics.denoiseLuminance', 45],
  ['optics.denoiseChroma', 46],
  ['effects.grain.amount', 47],
  ['effects.vignette.amount', 48],
];
const hash = (p) => createHash('sha256').update(p).digest('hex');
const measures = [];
for (const name of photos) {
  const file = 'apps/web/public/about/stories/' + name + '.webp',
    bytes = await readFile(file);
  const { data, info } = await sharp(bytes)
    .autoOrient()
    .resize(224, 176, { fit: 'inside' })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const image = { width: info.width, height: info.height, data: new Uint8ClampedArray(data) },
    sourceHash = hash(image.data);
  const base = createRecipeV4(),
    neutral = renderEditorRecipe(image, base);
  assert.deepEqual(neutral.data, image.data);
  for (const [path, id] of paths) {
    const tool = controls.get(path);
    assert.ok(tool, path);
    const values = [
      ...new Set(
        [
          tool.neutral + (tool.min - tool.neutral) * 0.5,
          tool.neutral,
          tool.neutral + (tool.max - tool.neutral) * 0.5,
        ].map((v) => Number(v.toFixed(3))),
      ),
    ];
    const results = [];
    for (const value of values) {
      const recipe = setEditorParameter(base, path, value),
        result = renderEditorRecipe(image, recipe);
      const tiled = renderEditorRecipeTiled(image, recipe, { tileSize: 79 });
      assert.deepEqual(tiled.data, result.data, path);
      assert.equal(hash(image.data), sourceHash);
      let changed = 0,
        absolute = 0;
      for (let i = 0; i < result.data.length; i += 4) {
        let different = false;
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(result.data[i + c] - data[i + c]);
          absolute += d;
          if (d) different = true;
        }
        assert.equal(result.data[i + 3], data[i + 3]);
        if (different) changed++;
      }
      if (value === tool.neutral) assert.equal(changed, 0, path);
      results.push({
        value,
        changed,
        meanAbsolute: absolute / (3 * info.width * info.height),
        hash: hash(result.data),
      });
    }
    measures.push({
      photo: name,
      photoHash: hash(bytes),
      id: 'M05-' + String(id).padStart(3, '0'),
      path,
      neutral: tool.neutral,
      results,
      tiled: true,
    });
  }
  console.log('Measured ' + name + ' using ' + paths.length + ' controls');
}
for (const [path] of paths)
  assert.ok(
    measures.some(
      (c) => c.path === path && c.results.some((r) => r.value !== c.neutral && r.changed > 0),
    ),
    path,
  );
await writeFile(
  resolve(out, 'results.json'),
  JSON.stringify({ photos, measurements: measures }, null, 2),
);
