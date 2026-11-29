import type { PlacedPhotoEdit } from '@ai-xiutu/contracts';
import { loadOfficePicture, type OfficeAssetResolver } from './office-images';

export function renderPlacedPhoto(
  blob: Blob,
  edit: PlacedPhotoEdit,
  signal?: AbortSignal,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL('./placed-photo.worker.ts', import.meta.url), {
      type: 'module',
    });
    const abort = () => {
      finish();
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    const timeout = window.setTimeout(() => {
      finish();
      reject(new Error('图片处理超时。'));
    }, 30000);
    function finish() {
      worker.terminate();
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }
    signal?.addEventListener('abort', abort, { once: true });
    worker.onerror = () => {
      finish();
      reject(new Error('当前设备无法渲染图片。'));
    };
    worker.onmessage = (event) => {
      finish();
      if (event.data.blob instanceof Blob) resolve(event.data.blob);
      else reject(new Error(event.data.error || '图片处理失败。'));
    };
    worker.postMessage({ blob, edit });
  });
}

export async function placedPhotoBlob(
  assetId: string,
  edit?: PlacedPhotoEdit,
  resolve?: OfficeAssetResolver,
) {
  const source = await loadOfficePicture(assetId, resolve);
  return edit ? renderPlacedPhoto(source, edit) : source;
}
