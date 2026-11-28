import { imageInfo } from './image-info';
import { LIMITS } from './kinds';
import { runPreviewWorker } from './preview-worker';

const maxThumbnailBytes = 8 * 1024 ** 2;
const maxResourceHeaders = 512;
const read = async (file: Blob, start: number, size: number) => new DataView(await file.slice(start, start + size).arrayBuffer());

export interface PsdInfo { width: number; height: number; version: 1 | 2; depth: number; mode: number; channels: number }
export interface PsdLayer { name: string; hidden: boolean; opacity: number; depth: number; group: boolean }
export interface PsdPicture {
  image: Blob;
  width: number;
  height: number;
  layers?: PsdLayer[];
  layerCount?: number;
  source: 'composite' | 'thumbnail';
}

export async function readPsdInfo(file: Blob): Promise<PsdInfo> {
  const b = await read(file, 0, 26);
  if (b.byteLength !== 26 || b.getUint32(0) !== 0x38425053) throw new Error('这不是有效的 PSD 或 PSB 文件。');
  const version = b.getUint16(4), channels = b.getUint16(12), depth = b.getUint16(22);
  const width = b.getUint32(18), height = b.getUint32(14), mode = b.getUint16(24);
  const maxSide = version === 1 ? 30_000 : 300_000;
  if ((version !== 1 && version !== 2) || !width || !height || width > maxSide || height > maxSide ||
    channels < 1 || channels > 56 || ![1, 8, 16, 32].includes(depth)) throw new Error('Photoshop 文件头的尺寸或颜色参数无效。');
  return { width, height, version, depth, mode, channels };
}

/** Adobe image resource 1036 contains the saved RGB JPEG thumbnail. Skip other resources by offset. */
export async function readPsdThumbnail(file: Blob, signal?: AbortSignal): Promise<PsdPicture | null> {
  const colorLength = await read(file, 26, 4);
  if (colorLength.byteLength !== 4) return null;
  const resources = 30 + colorLength.getUint32(0);
  const length = await read(file, resources, 4);
  if (length.byteLength !== 4) return null;
  let offset = resources + 4;
  const end = offset + length.getUint32(0);
  if (end > file.size) return null;
  for (let count = 0; offset + 12 <= end && count < maxResourceHeaders; count++) {
    signal?.throwIfAborted();
    const header = await read(file, offset, Math.min(266, end - offset));
    if (header.getUint32(0) !== 0x3842494d) return null;
    const nameBytes = header.getUint8(6) + 1;
    const sizeOffset = 6 + nameBytes + (nameBytes % 2);
    if (sizeOffset + 4 > header.byteLength) return null;
    const size = header.getUint32(sizeOffset);
    const data = offset + sizeOffset + 4;
    offset = data + size + (size % 2);
    if (offset > end) return null;
    if (header.getUint16(4) !== 1036 || size <= 28 || size > maxThumbnailBytes + 28) continue;
    const thumb = await read(file, data, 28);
    const jpegSize = thumb.getUint32(20);
    if (thumb.getUint32(0) !== 1 || !jpegSize || jpegSize > size - 28) continue;
    const image = file.slice(data + 28, data + 28 + jpegSize, 'image/jpeg');
    const pixels = imageInfo(new Uint8Array(await image.slice(0, 128 * 1024).arrayBuffer()));
    if (!pixels || pixels.format !== 'JPEG' || !pixels.width || !pixels.height ||
      pixels.width > 4096 || pixels.height > 4096 || pixels.width * pixels.height > 8_000_000) continue;
    return { image, width: pixels.width, height: pixels.height, source: 'thumbnail' };
  }
  return null;
}

export async function loadPsdPreview(file: Blob, signal: AbortSignal) {
  const info = await readPsdInfo(file);
  signal.throwIfAborted();
  const withinBudget = file.size <= LIMITS.psdBytes && info.width * info.height <= LIMITS.psdPixels &&
    Math.max(info.width, info.height) <= 8192 && info.channels <= 8;
  if (withinBudget) {
    try {
      const picture = await runPreviewWorker<PsdPicture>(
        new Worker(new URL('./psd-worker.ts', import.meta.url), { type: 'module' }), file,
        '浏览器无法启动 Photoshop 预览组件。', signal,
      );
      return { info, picture };
    } catch (failure) {
      signal.throwIfAborted();
      const picture = await readPsdThumbnail(file, signal);
      if (picture) return { info, picture };
      throw failure;
    }
  }
  const picture = await readPsdThumbnail(file, signal);
  if (!picture) throw new Error('此文件超过完整合成预览预算，且未附带可读缩略图。请下载原件，或在 Photoshop 中开启“最大兼容 PSD 和 PSB 文件”后重新保存。');
  return { info, picture };
}
