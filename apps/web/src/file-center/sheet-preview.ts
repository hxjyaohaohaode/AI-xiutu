import * as XLSX from 'xlsx';
import { zipSync } from 'fflate';
import { readZip } from './archives';
import { decodeText } from './convert';
import { LIMITS } from './kinds';

/**
 * Read-only workbook preview: every visible sheet as rows of display text
 * (the formatted value Excel shows), parsed with a bounded preview window.
 * Saving into the project still goes through the strict
 * importer on the range the user selects.
 */
export interface SheetPreview {
  name: string;
  rows: string[][];
  columns: number;
  /** Rows in the source sheet when more were present than were read. */
  totalRows?: number;
  partial?: boolean;
  totalColumns?: number;
  merges: { s: { r: number; c: number }; e: { r: number; c: number } }[];
}

const maxColumns = 1024;
const sheetByteBudget = 64 * 1024 ** 2;
const csvByteBudget = 8 * 1024 ** 2;
const maxCells = 500_000;

function completeDelimitedRows(text: string, separator: string) {
  let quoted = false, start = true, last = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') i++;
      else if (char === '"') quoted = false;
    } else if (start && char === '"') { quoted = true; start = false; }
    else if (char === '\n' || char === '\r') { last = i + 1; start = true; }
    else start = char === separator;
  }
  return text.slice(0, last);
}

export function readSheets(name: string, bytes: Uint8Array, maxRows = LIMITS.sheetRows, partial = false): SheetPreview[] {
  const lower = name.toLowerCase();
  const options = { dense: true, sheetRows: maxRows + 1, cellText: true, cellDates: false, cellFormula: false, cellStyles: false, cellHTML: false } as const;
  let book: XLSX.WorkBook;
  if (/\.(csv|tsv)$/.test(lower)) {
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : '';
    const raw = utf16 ? new TextDecoder(utf16).decode(bytes) : decodeText(bytes);
    const separator = lower.endsWith('.tsv') ? '\t' : ',';
    const text = partial ? completeDelimitedRows(raw, separator) : raw;
    if (!text) throw new Error('预览窗口中没有完整的一行，请拆分后打开。');
    book = XLSX.read(text, { ...options, type: 'string', raw: true, FS: separator });
  } else book = XLSX.read(bytes, { ...options, type: 'array' });
  const visible = book.SheetNames.filter((_, i) => !book.Workbook?.Sheets?.[i]?.Hidden).slice(0, 64);
  const cellsPerSheet = Math.floor(maxCells / Math.max(1, visible.length));
  return visible.map((sheetName) => {
    const sheet = book.Sheets[sheetName]!;
    const range = sheet['!ref'] ? XLSX.utils.decode_range(sheet['!ref']) : null;
    const columns = Math.min(maxColumns, (range?.e.c ?? -1) + 1);
    const rowLimit = columns ? Math.min(maxRows, Math.floor(cellsPerSheet / columns), (range?.e.r ?? -1) + 1) : 0;
    const rows = rowLimit > 0 ? (XLSX.utils.sheet_to_json<string[]>(sheet, {
      header: 1, raw: false, defval: '', blankrows: true, range: { s: { r: 0, c: 0 }, e: { r: rowLimit - 1, c: columns - 1 } },
    }) as unknown[][]).map((row) => row.map((v) => (v == null ? '' : String(v)))) : [];
    while (rows.length && rows[rows.length - 1]!.every((v) => !v)) rows.pop();
    const full = sheet['!fullref'] ? XLSX.utils.decode_range(sheet['!fullref']) : range;
    const totalRows = !partial && full && full.e.r + 1 > rowLimit ? full.e.r + 1 : undefined;
    const totalColumns = full && full.e.c + 1 > columns ? full.e.c + 1 : undefined;
    return {
      name: sheetName,
      rows,
      columns,
      ...(totalRows ? { totalRows } : {}),
      ...(totalColumns ? { totalColumns } : {}),
      ...(partial ? { partial: true } : {}),
      merges: (sheet['!merges'] ?? []).slice(0, 2000),
    };
  });
}

/** Excel column letters: 0 → A, 26 → AA. */
export function columnName(index: number) {
  let s = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** CSV for a selected rectangle (quoted where needed), used to save part of a large sheet. */
export function rangeCsv(rows: string[][], r0: number, c0: number, r1: number, c1: number) {
  const out: string[] = [];
  for (let r = r0; r <= r1; r++) {
    const cells: string[] = [];
    for (let c = c0; c <= c1; c++) {
      const v = rows[r]?.[c] ?? '';
      cells.push(/[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
    }
    out.push(cells.join(','));
  }
  return out.join('\n');
}

export async function readSheetBlob(name: string, blob: Blob) {
  if (/\.(csv|tsv)$/i.test(name)) return readSheets(name, new Uint8Array(await blob.slice(0, csvByteBudget).arrayBuffer()), LIMITS.sheetRows, blob.size > csvByteBudget);
  if (/\.(xlsx|xlsm|xlsb)$/i.test(name)) {
    const { items } = await readZip(blob, '');
    const parts: Record<string, Uint8Array> = Object.create(null);
    let total = 0;
    for (const item of items) {
      if (!/^(?:\[Content_Types\]\.xml|_rels\/\.rels|xl\/(?:workbook|styles|sharedStrings|metadata|calcChain)\.(?:xml|bin)|xl\/_rels\/workbook\.(?:xml|bin)\.rels|xl\/worksheets\/[^/]+\.(?:xml|bin)|xl\/theme\/[^/]+\.xml)$/.test(item.path)) continue;
      if (item.unavailable || Object.hasOwn(parts, item.path) || total + item.size > sheetByteBudget)
        throw new Error('工作簿的数据部件无法读取或超过 64 MiB，请拆分工作表后打开。');
      parts[item.path] = new Uint8Array(await (await item.blob()).arrayBuffer());
      total += item.size;
    }
    if (!parts['xl/workbook.xml'] && !parts['xl/workbook.bin']) throw new Error('文件中没有有效的 Excel 工作簿。');
    return readSheets(name, zipSync(parts, { level: 0 }));
  }
  if (blob.size > sheetByteBudget) throw new Error('此表格格式超过 64 MiB 的预览限额，请拆分或另存为 XLSX。');
  return readSheets(name, new Uint8Array(await blob.arrayBuffer()));
}
