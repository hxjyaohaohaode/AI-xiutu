/** A preview worker belongs to one operation. Replacing the preview stops the old work. */
export function runPreviewWorker<T>(worker: Worker, input: unknown, failure: string, signal?: AbortSignal, milliseconds = 45_000) {
  return new Promise<T>((resolve, reject) => {
    const finish = () => {
      worker.terminate();
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    };
    const fail = (error: unknown) => { finish(); reject(error); };
    const abort = () => fail(signal?.reason);
    const timeout = setTimeout(() => fail(new Error('处理时间超过预览预算。')), milliseconds);
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<{ result: T } | { error: string }>) => {
      if ('error' in data) return fail(new Error(data.error));
      finish();
      resolve(data.result);
    };
    worker.onerror = () => fail(new Error(failure));
    worker.onmessageerror = () => fail(new Error(failure));
    try { worker.postMessage(input); } catch (error) { fail(error); }
  });
}
