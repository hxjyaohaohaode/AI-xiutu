import { getUnrar } from 'node-unrar-js/esm/js/unrar.singleton.js';
import wasmUrl from 'node-unrar-js/esm/js/unrar.wasm?url';
import { rarError, runRarOperation, type RarOperation } from './rar-reader';

self.onmessage = async ({ data }: MessageEvent<{ archive: Blob; operation: RarOperation }>) => {
  try {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw new Error('无法加载 RAR 解压组件，请重试。');
    const module = await getUnrar({ wasmBinary: await response.arrayBuffer() });
    const reader = new FileReaderSync();
    const result = runRarOperation(module, data.archive.size,
      (start, end) => new Uint8Array(reader.readAsArrayBuffer(data.archive.slice(start, end))), data.operation);
    if ('bytes' in result) (self as unknown as DedicatedWorkerGlobalScope).postMessage({ result }, [result.bytes.buffer]);
    else self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: rarError(error) });
  }
};
