import { createRecipe, renderRecipe } from '@ai-xiutu/editor';
import type { PlacedPhotoEdit } from '@ai-xiutu/contracts';

self.onmessage = async (event: MessageEvent<{ blob: Blob; edit: PlacedPhotoEdit }>) => {
  try {
    const { blob, edit } = event.data;
    // Project assets served by both private and public office routes are normalized PNG.
    const head = new DataView(await blob.slice(0, 24).arrayBuffer());
    if (
      head.byteLength < 24 ||
      head.getUint32(0) !== 0x89504e47 ||
      head.getUint32(12) !== 0x49484452
    )
      throw new Error('此图片需要先转换为项目 PNG 素材。');
    const w = head.getUint32(16),
      h = head.getUint32(20);
    if (!w || !h || w * h > 64_000_000 || Math.max(w, h) > 32768)
      throw new Error('图片尺寸超过办公排版处理范围。');
    const scale = Math.min(1, 1920 / Math.max(w, h));
    const width = Math.max(1, Math.round(w * scale)),
      height = Math.max(1, Math.round(h * scale));
    const bitmap = await createImageBitmap(blob, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: 'high',
    });
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    try {
      if (!ctx) throw new Error('当前设备无法渲染图片。');
      ctx.drawImage(bitmap, 0, 0, width, height);
    } finally {
      bitmap.close();
    }
    const { version, rotation = 0, flipX = false, flipY = false, crop, curves, ...adjustments } = edit;
    const recipe = createRecipe({
      adjustments,
      ...(curves ? {curves} : {}),
      geometry: { rotation, flipX, flipY, crop: crop ?? null },
    });
    const result = renderRecipe(ctx.getImageData(0, 0, width, height), recipe);
    canvas.width = result.width;
    canvas.height = result.height;
    const pixels = ctx.createImageData(result.width, result.height);
    pixels.data.set(result.data);
    ctx.putImageData(pixels, 0, 0);
    self.postMessage({ blob: await canvas.convertToBlob({ type: 'image/png' }) });
  } catch (cause) {
    self.postMessage({ error: cause instanceof Error ? cause.message : '图片处理失败。' });
  }
};
