import { initializeCanvas, readPsd, type Layer } from 'ag-psd';
import type { PsdLayer, PsdPicture } from './psd-preview';

self.onmessage = async ({ data: file }: MessageEvent<Blob>) => {
  try {
    initializeCanvas((width, height) => new OffscreenCanvas(width, height) as unknown as HTMLCanvasElement);
    const psd = readPsd(await file.arrayBuffer(), { skipLayerImageData: true, skipThumbnail: true });
    if (!psd.canvas) throw new Error('文件没有保存合成图像。请在 Photoshop 中开启“最大兼容 PSD 和 PSB 文件”后重新保存。');

    const layers: PsdLayer[] = [];
    let layerCount = 0;
    const walk = (children: Layer[] | undefined, depth: number) => {
      if (!children) return;
      for (let i = children.length - 1; i >= 0; i--) {
        const layer = children[i]!;
        layerCount++;
        if (layers.length < 500) layers.push({ name: layer.name ?? '', hidden: !!layer.hidden,
          opacity: Math.round((layer.opacity ?? 1) * 100), depth: Math.min(depth, 10), group: !!layer.children });
        walk(layer.children, depth + 1);
      }
    };
    walk(psd.children, 0);
    const canvas = psd.canvas as unknown as OffscreenCanvas;
    const result: PsdPicture = { image: await canvas.convertToBlob({ type: 'image/png' }),
      width: canvas.width, height: canvas.height, layers, layerCount, source: 'composite' };
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : '无法解码这个 Photoshop 合成图像。可下载原件查看。' });
  }
};
