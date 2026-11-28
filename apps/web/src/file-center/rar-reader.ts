import { Extractor, type FileHeader, type SeekMethod } from 'node-unrar-js/esm/js/Extractor.js';
import { LIMITS } from './kinds';

export type RarEntry = Pick<FileHeader, 'name' | 'time' | 'unpSize' | 'packSize' | 'flags'>;
export type RarOperation = { type: 'list' } | { type: 'extract'; index: number; entry: RarEntry };
export type RarResult = { entries: RarEntry[]; truncated: boolean } | { bytes: Uint8Array<ArrayBuffer> };
export type RarRunner = (archive: Blob, operation: RarOperation, signal?: AbortSignal) => Promise<RarResult>;

const readWindow = 128 * 1024;

/** Connects the pinned UnRAR module's file callbacks to a single read-only source and a bounded output. */
class RangeExtractor extends Extractor {
  protected _filePath = 'preview.rar';
  private position = 0;
  private windowStart = -1;
  private window = new Uint8Array();
  private written = 0;

  constructor(
    module: ConstructorParameters<typeof Extractor>[0],
    private readonly inputSize: number,
    private readonly readRange: (start: number, end: number) => Uint8Array<ArrayBuffer>,
    private readonly output?: Uint8Array<ArrayBuffer>,
  ) {
    super(module);
    module.extractor = this;
  }

  protected open(name: string) { return name === this._filePath ? 1 : 0; }
  protected create() { return this.output ? 2 : 0; }
  protected closeFile(fd: number) { if (fd === 1) this.position = 0; }
  protected tell(fd: number) { return fd === 1 ? this.position : -1; }

  protected seek(fd: number, offset: number, from: SeekMethod) {
    const position = offset + (from === 'CUR' ? this.position : from === 'END' ? this.inputSize : 0);
    if (fd !== 1 || !Number.isSafeInteger(position) || position < 0 || position > this.inputSize) return false;
    this.position = position;
    return true;
  }

  protected read(fd: number, pointer: number, length: number) {
    if (fd !== 1 || length < 0) return -1;
    const size = Math.min(length, this.inputSize - this.position);
    if (size === 0) return 0;
    if (size > 4 * 1024 ** 2 || pointer < 0 || pointer + size > this.unrar.HEAPU8.length) return -1;
    if (this.position < this.windowStart || this.position + size > this.windowStart + this.window.length) {
      this.windowStart = this.position;
      this.window = this.readRange(this.position, Math.min(this.inputSize, this.position + Math.max(readWindow, size)));
    }
    const start = this.position - this.windowStart;
    this.unrar.HEAPU8.set(this.window.subarray(start, start + size), pointer);
    this.position += size;
    return size;
  }

  protected write(fd: number, pointer: number, size: number) {
    if (fd !== 2 || !this.output || size < 0 || this.written + size > this.output.length) return false;
    this.output.set(this.unrar.HEAPU8.subarray(pointer, pointer + size), this.written);
    this.written += size;
    return true;
  }

  complete() { return this.written === this.output?.length; }
}

function verifyArchive(flags: ReturnType<RangeExtractor['getFileList']>['arcHeader']['flags']) {
  if (flags.headerEncrypted) throw new Error('RAR 压缩包的文件名已加密，需要密码才能打开。');
  if (flags.volume) throw new Error('这是分卷 RAR 的一部分，请把所有分卷解压后再打开。');
}

export function rarEntryProblem(entry: RarEntry) {
  if (entry.flags.encrypted) return '这是加密条目，需要密码才能打开。';
  if (!Number.isSafeInteger(entry.unpSize) || entry.unpSize < 0 || entry.unpSize > LIMITS.rarEntryBytes)
    return '这个 RAR 条目解压后超过 96 MiB，请下载原压缩包后解压。';
  if (entry.unpSize > 16 * 1024 ** 2 && entry.unpSize > entry.packSize * LIMITS.entryRatio)
    return '该条目的压缩比异常，已停止解压。';
  return undefined;
}

/** Call once per worker. Even an early return is disposed when the worker exits. */
export function runRarOperation(
  module: ConstructorParameters<typeof Extractor>[0],
  size: number,
  readRange: (start: number, end: number) => Uint8Array<ArrayBuffer>,
  operation: RarOperation,
): RarResult {
  if (operation.type === 'list') {
    const archive = new RangeExtractor(module, size, readRange).getFileList();
    verifyArchive(archive.arcHeader.flags);
    const entries: RarEntry[] = [];
    for (const { name, time, unpSize, packSize, flags } of archive.fileHeaders) {
      if (entries.length === LIMITS.archiveEntries) return { entries, truncated: true };
      entries.push({ name, time, unpSize, packSize, flags });
    }
    return { entries, truncated: false };
  }

  const problem = rarEntryProblem(operation.entry);
  if (problem) throw new Error(problem);
  const bytes = new Uint8Array(operation.entry.unpSize);
  const extractor = new RangeExtractor(module, size, readRange, bytes);
  let index = 0;
  const archive = extractor.extract({ files: (header) => {
    if (index++ !== operation.index) return false;
    return !header.flags.directory && !header.flags.encrypted && header.name === operation.entry.name && header.unpSize === bytes.length;
  } });
  verifyArchive(archive.arcHeader.flags);
  if (archive.files.next().done || !extractor.complete()) throw new Error('RAR 条目不存在或内容不完整。');
  return { bytes };
}

export function rarError(error: unknown) {
  if (error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)) return error.message;
  const reason = (error as { reason?: string })?.reason;
  if (reason === 'ERAR_MISSING_PASSWORD' || reason === 'ERAR_BAD_PASSWORD') return '该 RAR 需要密码，无法在浏览器中打开。';
  if (reason === 'ERAR_BAD_ARCHIVE' || reason === 'ERAR_UNKNOWN_FORMAT') return '这不是有效的 RAR 压缩包，或文件已损坏。';
  if (reason === 'ERAR_BAD_DATA') return '压缩包数据校验失败，文件可能已损坏。';
  if (reason === 'ERAR_NO_MEMORY') return '压缩包太大，浏览器内存不足。';
  return '无法读取这个 RAR 压缩包，文件可能已损坏或不完整。';
}
