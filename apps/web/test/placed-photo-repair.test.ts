import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { blankPresentation } from '../src/project-files/presentation-model';
import { placedPhotoEditSchema, readPresentation, writePresentation } from '@ai-xiutu/contracts';
import { createRecipe, renderRecipe } from '@ai-xiutu/editor';
import { placedPhotoPixels } from '../src/project-files/placed-photo-pixels';

test('spot repair uses source coordinates before slide crop/rotation, leaves the source and other placements intact', () => {
  const w = 90,
    h = 60,
    data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4,
        c = x === 30 && y === 25 ? 0 : 165;
      data.set([c, c, c, 255], p);
    }
  const source = { width: w, height: h, data },
    before = data.slice();
  const point = { x: (30 + 0.5) / w, y: (25 + 0.5) / h, radius: 0.06 },
    healing = { recipeVersion: 4 as const, points: [point] };
  const edited = placedPhotoPixels(source, { version: 1, healing });
  assert.ok(edited.data[(25 * w + 30) * 4]! > 120);
  assert.deepEqual(data, before);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (Math.hypot(x - 30, y - 25) > 4)
        assert.equal(edited.data[(y * w + x) * 4], before[(y * w + x) * 4]);
  const crop = { x: 0.1, y: 0.1, width: 0.65, height: 0.65 };
  const transformed = placedPhotoPixels(source, {
    version: 1,
    healing,
    rotation: 90,
    flipX: true,
    crop,
  });
  assert.deepEqual(
    transformed,
    renderRecipe(
      edited,
      createRecipe({ geometry: { rotation: 90, flipX: true, flipY: false, crop } }),
    ),
  );
  assert.deepEqual(placedPhotoPixels(source, { version: 1 }).data, before);
  const original = blankPresentation('Photo'),
    picture = {
      id: randomUUID(),
      rotation: 0,
      kind: 'image' as const,
      x: 35,
      y: 70,
      width: 280,
      height: 200,
      assetId: randomUUID(),
      alt: 'Sample',
    };
  original.slides[0]!.elements.push(
    { ...picture, edit: { version: 1, healing, crop } },
    { ...picture, id: randomUUID() },
  );
  const saved = readPresentation(writePresentation(original)!);
  assert.deepEqual(saved?.slides[0]?.elements[0], original.slides[0]!.elements[0]);
  assert.deepEqual(saved?.slides[0]?.elements[1], original.slides[0]!.elements[1]);
  assert.equal(
    placedPhotoEditSchema.safeParse({
      version: 1,
      healing: { recipeVersion: 4, points: Array(17).fill(point) },
    }).success,
    false,
  );
});
