import assert from 'node:assert/strict';
import { test } from 'node:test';
import { channelClipping, createRecipe, renderRecipe, sampleWhiteBalance } from '../src/index.js';

test('neutral patch inverts the reference colour gains and ignores transparent and clipped samples', () => {
  const width = 7,
    height = 5,
    data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([136, 121, 113, 255], i);
  data.set([255, 255, 255, 255], 4 * (width * 2 + 2));
  data.set([20, 230, 32, 0], 4 * (width * 2 + 3));
  const src = { width, height, data },
    sample = sampleWhiteBalance(src, 0.5, 0.5)!;
  assert.deepEqual(sample.rgb, [136, 121, 113]);
  assert.equal(sample.limited, false);
  const rendered = renderRecipe(
    src,
    createRecipe({ adjustments: { temperature: sample.temperature, tint: sample.tint } }),
  );
  const rgb = Array.from(rendered.data.subarray(0, 3));
  assert.ok(Math.max(...rgb) - Math.min(...rgb) <= 1);
  assert.deepEqual(Array.from(data.subarray(0, 3)), [136, 121, 113]);
  assert.equal(
    sampleWhiteBalance(
      { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) },
      0,
      0,
    ),
    null,
  );
  assert.equal(sampleWhiteBalance(src, NaN, 0), null);
});
test('rendered clipping overlay distinguishes individual saturated and empty channels, shared extremes and alpha', () => {
  const data = new Uint8ClampedArray([
    0, 22, 44, 255, 40, 255, 60, 255, 255, 0, 44, 128, 0, 255, 255, 0, 1, 254, 19, 255,
  ]);
  const got = channelClipping({ width: 5, height: 1, data });
  assert.deepEqual([got.shadow, got.highlight, got.both, got.visible], [2, 2, 1, 4]);
  assert.ok(got.overlay[2]! > got.overlay[0]!);
  assert.ok(got.overlay[4]! > got.overlay[6]!);
  assert.equal(got.overlay[11], 105);
  assert.ok(got.overlay.slice(12).every((v) => v === 0));
});
