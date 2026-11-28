import { readSheetBlob } from './sheet-preview';

self.onmessage = async (event: MessageEvent<{ name: string; blob: Blob }>) => {
  try {
    const result = await readSheetBlob(event.data.name, event.data.blob);
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
