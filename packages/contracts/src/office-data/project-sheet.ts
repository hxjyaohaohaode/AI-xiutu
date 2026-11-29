import { z } from 'zod';
import { sheetFormSchema } from './sheet-form.js';
import { personalSheetViewSchema } from './personal-view.js';
import { delimited, type DataTable } from './table.js';
import { columnName, translateFormula } from './formulas.js';
export { columnName } from './formulas.js';

const formulaPrefix = '> Formulas v1 ';
const viewPrefix = '> Sheet view v1 ';
const viewSchema = personalSheetViewSchema.extend({
  mode: z.enum(['grid','records','board','form','calendar','gantt']),
  form: sheetFormSchema.optional(),
});
export type SheetView = z.infer<typeof viewSchema>;
export const defaultSheetView:SheetView = {mode:'grid',group:1,order:'source',sort:0,query:''};

export type ProjectSheet = { source: string; filename: string; range: string; table: DataTable; view?:SheetView };

/** An imported provenance header or a standalone typed sheet is editable as a grid.
 * A prose document containing a Markdown table stays a document. */
export function readProjectSheet(body: string): ProjectSheet | null {
  if (!body.includes('sheet-tsv\n')) return null;
  let formulas: Record<string, string> | undefined;
  if (body.startsWith(formulaPrefix)) {
    const end = body.indexOf('\n\n');
    if (end < 0) return null;
    try {
      const parsed = JSON.parse(body.slice(formulaPrefix.length, end));
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const entries = Object.entries(parsed);
      if (
        entries.length > 1024 ||
        entries.some(
          ([address, value]) =>
            !/^[A-Z]{1,3}[1-9]\d{0,5}$/.test(address) ||
            typeof value !== 'string' ||
            value.length > 1024 ||
            !value.startsWith('='),
        )
      )
        return null;
      formulas = Object.fromEntries(entries as [string, string][]);
      body = body.slice(end + 2);
    } catch {
      return null;
    }
  }
  let view:SheetView|undefined, viewHeader='';
  if(body.startsWith(viewPrefix)){
    const end=body.indexOf('\n\n');if(end<0)return null;
    try{ const result=viewSchema.safeParse(JSON.parse(body.slice(viewPrefix.length,end)));if(!result.success)return null;view=result.data; }
    catch{return null;}
    viewHeader=body.slice(0,end+2);body=body.slice(end+2);
  }
  const header =
    /^> ("(?:[^"\\]|\\.)*") · ("(?:[^"\\]|\\.)*")!([A-Z]+[1-9]\d*:[A-Z]+[1-9]\d*)\n> SHA-256 [a-f0-9]{64}\n(?:> [0-9]+ cached formula value\(s\)\n)?\n/.exec(
      body,
    );
  const rest = header ? body.slice(header[0].length) : body;
  const open = /^(`{3,})sheet-tsv\n/.exec(rest);
  if (!open || !rest.endsWith('\n' + open[1])) return null;
  const literals = new Set<number>();
  const rows = delimited(rest.slice(open[0].length, -open[1]!.length - 1), '\t', literals);
  if (!rows) return null;
  if (view?.form?.questions.some(q => q.column >= rows[0]!.length)) return null;
  if (formulas) {
    const addresses = new Set(Object.keys(formulas));
    for (let r = 1; addresses.size && r < rows.length; r++)
      for (let c = 0; c < rows[0]!.length; c++) addresses.delete(columnName(c) + (r + 1));
    if (addresses.size) return null;
  }
  try {
    return {
      filename: header ? JSON.parse(header[1]!) : '',
      range: header ? JSON.parse(header[2]!) + '!' + header[3] : '',
      source: viewHeader + (header?.[0] ?? ''), ...(view?{view}:{}),
      table: {
        kind: 'table',
        line: 0,
        headers: rows[0]!,
        rows: rows.slice(1),
        textCells: literals,
        ...(formulas ? { formulas } : {}),
      },
    };
  } catch {
    return null;
  }
}

export function editProjectCell(sheet: ProjectSheet, row: number, col: number, value: string) {
  const { table } = sheet;
  if (
    !Number.isInteger(row) ||
    !Number.isInteger(col) ||
    row < 0 ||
    row > table.rows.length ||
    col < 0 ||
    col >= table.headers.length ||
    value.length > 32767 ||
    (!row && !value.trim())
  )
    return null;
  const cells = [table.headers, ...table.rows].map((r) => [...r]);
  const text = new Set(table.textCells);
  const formulas = { ...table.formulas };
  const address = columnName(col) + (row + 1),
    index = row * table.headers.length + col;
  const expression = row > 0 && value.startsWith('=');
  if (
    expression &&
    (value.length > 1024 || (!formulas[address] && Object.keys(formulas).length >= 1024))
  )
    return null;
  if (expression) formulas[address] = value;
  else delete formulas[address];
  const literal = row > 0 && value.startsWith("'");
  if (literal) text.add(index);
  else if (expression || table.formulas?.[address]) text.delete(index);
  cells[row]![col] = expression ? '' : literal ? value.slice(1) : value;
  return storeSheet(sheet.source, cells, text, formulas);
}

export function pasteProjectCells(sheet: ProjectSheet, row: number, col: number, clipboard: string) {
  if (clipboard.length > 100000 || !Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0) return null;
  const data = delimited(clipboard.replace(/\r\n?/g, '\n'), '\t', undefined, true);
  if (!data?.length) return null;
  return writeGrid(sheet, row, col, data);
}

function writeGrid(sheet: ProjectSheet, row: number, col: number, data: string[][]) {
  const table = sheet.table, oldWidth = table.headers.length;
  const width = Math.max(oldWidth, col + data[0]!.length), height = Math.max(table.rows.length + 1, row + data.length);
  if (width > 256 || height > 1000 || width * height > 40000) return null;
  const source = [table.headers, ...table.rows];
  const cells = Array.from({length:height}, (_,r) => Array.from({length:width}, (_,c) => source[r]?.[c] ?? (r ? '' : columnName(c))));
  const text = new Set<number>(), formulas = {...table.formulas};
  table.textCells?.forEach(index => text.add(Math.floor(index / oldWidth) * width + index % oldWidth));
  for (const [dy, values] of data.entries()) for (const [dx, value] of values.entries()) {
    const r = row + dy, c = col + dx, pos = r * width + c, address = columnName(c) + (r + 1);
    if (value.length > 32767 || (!r && !value.trim())) return null;
    text.delete(pos);
    delete formulas[address];
    if (r && value.startsWith('=')) {
      if (value.length > 1024) return null;
      formulas[address] = value;
      cells[r]![c] = '';
    } else {
      const literal = r > 0 && value.startsWith("'");
      if (literal) text.add(pos);
      cells[r]![c] = literal ? value.slice(1) : value;
    }
  }
  if (Object.keys(formulas).length > 1024) return null;
  return storeSheet(sheet.source,cells,text,formulas);
}

export function fillProjectCells(sheet: ProjectSheet, row: number, col: number, direction: 'down' | 'right', count: number) {
  if (![row,col,count].every(Number.isInteger) || row < 1 || col < 0 || count < 1 || count > 999) return null;
  const table = sheet.table, source = table.rows[row - 1]?.[col];
  if (source === undefined) return null;
  const formula = table.formulas?.[columnName(col) + (row + 1)];
  const literal = (table.textCells?.has(row * table.headers.length + col) || /^[=']/.test(source) ? "'" : '') + source;
  const data: string[][] = [];
  for (let step = 1; step <= count; step++) {
    const value = formula ? translateFormula(formula, direction === 'down' ? step : 0, direction === 'right' ? step : 0) : literal;
    if (value === null) return null;
    if (direction === 'down' || !data.length) data.push([value]);
    else data[0]!.push(value);
  }
  return writeGrid(sheet, row + Number(direction === 'down'), col + Number(direction === 'right'), data);
}

function storeSheet(
  source: string,
  cells: string[][],
  text: ReadonlySet<number>,
  formulas: Record<string, string>,
) {
  const tsv = cells
    .map((row, r) =>
      row
        .map((value, c) =>
          !r || text.has(r * row.length + c) || /[\t\r\n"]/.test(value)
            ? '"' + value.replaceAll('"', '""') + '"'
            : value,
        )
        .join('\t'),
    )
    .join('\n');
  let longest = 2;
  const tick = String.fromCharCode(96);
  for (const m of tsv.matchAll(new RegExp(tick + '+', 'g')))
    longest = Math.max(longest, m[0].length);
  const fence = tick.repeat(longest + 1);
  const metadata = Object.keys(formulas).length
    ? formulaPrefix + JSON.stringify(formulas) + '\n\n'
    : '';
  const body = metadata + source + fence + 'sheet-tsv\n' + tsv + '\n' + fence;
  return body.length <= 100000 ? body : null;
}

export function setProjectSheetView(sheet:ProjectSheet,view:SheetView) {
  if(!viewSchema.safeParse(view).success || view.group>=sheet.table.headers.length || view.sort>=sheet.table.headers.length || view.form?.questions.some(q => q.column >= sheet.table.headers.length) || [view.startColumn,view.endColumn,view.taskColumn,view.dependencyColumn].some(c=>c!==undefined && c>=sheet.table.headers.length))return null;
  const provenance = sheet.source.startsWith(viewPrefix)?sheet.source.slice(sheet.source.indexOf('\n\n')+2):sheet.source;
  const source = viewPrefix+JSON.stringify(view)+'\n\n'+provenance;
  return storeSheet(source,[sheet.table.headers,...sheet.table.rows],sheet.table.textCells??new Set(),{...sheet.table.formulas});
}

export function addProjectRecord(sheet:ProjectSheet,values:string[]) {
  if(values.length!==sheet.table.headers.length||!values.some(v=>v.trim()))return null;
  const table=sheet.table,blank=table.rows.findIndex((r,i)=>r.every((v,c)=>!v&&!table.formulas?.[columnName(c)+(i+2)]));
  // Form responses are user data. A leading equals sign stays literal.
  return writeGrid(sheet,blank<0?table.rows.length+1:blank+1,0,[values.map(v=>/^[=']/.test(v)?"'"+v:v)]);
}

export function emptyProjectSheet(headers: string[]) {
  return storeSheet(
    '',
    [headers, ...Array.from({ length: 8 }, () => headers.map(() => ''))],
    new Set(),
    {},
  )!;
}

export function expandProjectSheet(
  sheet: ProjectSheet,
  dimension: 'row' | 'column',
  label: string,
) {
  const { table } = sheet,
    width = table.headers.length;
  const cells = [table.headers, ...table.rows].map((row) => [...row]);
  const text = new Set<number>();
  if (dimension === 'row') {
    if (cells.length >= 1000 || (cells.length + 1) * width > 40000) return null;
    cells.push(Array<string>(width).fill(''));
    table.textCells?.forEach((index) => text.add(index));
  } else {
    if (width >= 256 || cells.length * (width + 1) > 40000) return null;
    cells.forEach((row, r) => row.push(r ? '' : label));
    table.textCells?.forEach((index) =>
      text.add(Math.floor(index / width) * (width + 1) + (index % width)),
    );
  }
  return storeSheet(sheet.source, cells, text, { ...table.formulas });
}
