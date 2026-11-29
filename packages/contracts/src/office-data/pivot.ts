import { z } from 'zod';
import { calculatedTable, columnName } from './formulas.js';
import { numericCell, type DataTable } from './table.js';

const field = z.string().min(1).max(512);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(validDay);
export const pivotFunctions = ['count', 'sum', 'average', 'min', 'max', 'distinct'] as const;
export const pivotNames = {
  count: '记录数',
  sum: '求和',
  average: '平均值',
  min: '最小值',
  max: '最大值',
  distinct: '非空去重数',
} as const;
export const pivotSpecSchema = z
  .object({
    row: field,
    column: field.optional(),
    value: field.optional(),
    op: z.enum(pivotFunctions),
    grain: z.enum(['value', 'day', 'month', 'quarter', 'year']).default('value'),
    filter: z
      .object({ field, equals: z.string().max(512) })
      .strict()
      .optional(),
    period: z
      .object({ field, from: day, to: day })
      .strict()
      .refine((v) => v.from <= v.to)
      .optional(),
    order: z.enum(['source', 'ascending', 'descending']).default('source'),
    top: z.number().int().min(1).max(100).optional(),
  })
  .strict()
  .refine((v) => v.op === 'count' || !!v.value)
  .refine((v) => v.column !== v.row);
export type PivotSpec = z.infer<typeof pivotSpecSchema>;

function validDay(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
function fieldIndex(table: DataTable, name: string) {
  const index = table.headers.indexOf(name);
  if (index < 0 || table.headers.lastIndexOf(name) !== index)
    throw Error('统计字段缺失或重名，请重新选择。');
  return index;
}
function groupLabel(raw: string, grain: PivotSpec['grain']) {
  if (!raw || grain === 'value') return raw;
  if (!validDay(raw)) throw Error('日期分组需要有效的 YYYY-MM-DD 日期。');
  if (grain === 'year') return raw.slice(0, 4);
  if (grain === 'month') return raw.slice(0, 7);
  if (grain === 'quarter') return raw.slice(0, 4) + ' Q' + Math.ceil(Number(raw.slice(5, 7)) / 3);
  return raw;
}
function unusedLabel(label: string, existing: Iterable<string>) {
  const taken = new Set(existing);
  let result = label;
  while (taken.has(result)) result += ' ·';
  return result;
}
export type PivotCell = { value: number | null; records: number[]; numeric: number };
export type PivotRow = { label: string; cells: PivotCell[]; total: PivotCell };
export type PivotResult = {
  columns: string[];
  rows: PivotRow[];
  totals: PivotCell[];
  grand: PivotCell;
  population: number;
  percent: boolean;
};

export function analyzeSheet(input: DataTable, spec: PivotSpec): PivotResult {
  const table = calculatedTable(input);
  const row = fieldIndex(table, spec.row),
    col = spec.column ? fieldIndex(table, spec.column) : -1;
  const measure = spec.op !== 'count' && spec.value ? fieldIndex(table, spec.value) : -1;
  const filter = spec.filter ? fieldIndex(table, spec.filter.field) : -1,
    date = spec.period ? fieldIndex(table, spec.period.field) : -1;
  const cells = new Map<string, number[]>(),
    splits = new Set<string>(),
    all: number[] = [],
    splitKeys = new Map<number, string>();
  const numbers = new Map<number, number>(),
    distinctKeys = new Map<number, string>();
  let population = 0,
    percent: boolean | undefined;
  for (const [i, values] of table.rows.entries()) {
    if (
      !values.some((v) => v !== '') &&
      !input.headers.some((_, j) => input.formulas?.[columnName(j) + (i + 2)])
    )
      continue;
    population++;
    if (filter >= 0 && values[filter] !== spec.filter!.equals) continue;
    if (date >= 0) {
      const value = values[date]!;
      if (!value) continue;
      if (!validDay(value)) throw Error('日期筛选需要有效的 YYYY-MM-DD 日期。');
      if (value < spec.period!.from || value > spec.period!.to) continue;
    }
    const name = groupLabel(values[row]!, spec.grain),
      key = col < 0 ? '' : values[col]!;
    splits.add(key);
    splitKeys.set(i, key);
    all.push(i);
    const bucket = cells.get(name);
    if (bucket) bucket.push(i);
    else cells.set(name, [i]);
    if (measure < 0) continue;
    const raw = values[measure]!,
      literal = table.textCells?.has((i + 1) * table.headers.length + measure) ?? false;
    if (raw !== '') distinctKeys.set(i, JSON.stringify([literal, raw]));
    if (literal || spec.op === 'distinct') continue;
    const parsed = numericCell(raw);
    if (parsed) {
      if (percent !== undefined && percent !== parsed.percent)
        throw Error('数值与百分比混用，请选择同一单位的字段。');
      numbers.set(i, parsed.value);
      percent = parsed.percent;
    }
  }
  function aggregate(records: number[]): PivotCell {
    const numeric = records.flatMap((i) => (numbers.has(i) ? [numbers.get(i)!] : []));
    let value: number | null = null;
    switch (spec.op) {
      case 'count':
        value = records.length;
        break;
      case 'distinct':
        value = new Set(records.flatMap((i) => (distinctKeys.has(i) ? [distinctKeys.get(i)!] : [])))
          .size;
        break;
      case 'sum':
      case 'average':
        if (numeric.length) {
          const sum = numeric.reduce((n, v) => n + v, 0);
          value = spec.op === 'sum' ? sum : sum / numeric.length;
        }
        break;
      case 'min':
        if (numeric.length) value = Math.min(...numeric);
        break;
      case 'max':
        if (numeric.length) value = Math.max(...numeric);
        break;
    }
    return { value, records, numeric: numeric.length };
  }
  const blank = unusedLabel('（空白）', [...cells.keys(), ...splits]);
  const keys = col < 0 ? [''] : [...splits];
  const visibleGroups = spec.top ? Math.min(cells.size, spec.top + 1) : cells.size;
  if (visibleGroups > 256 || keys.length > 14)
    throw Error('分组过多，请缩小时间范围、筛选类别或限制排名。');
  const cross = (ids: number[]) => {
    if (col < 0) return [aggregate(ids)];
    const byColumn = new Map<string, number[]>();
    for (const i of ids) {
      const key = splitKeys.get(i)!;
      const list = byColumn.get(key);
      if (list) list.push(i);
      else byColumn.set(key, [i]);
    }
    return keys.map((k) => aggregate(byColumn.get(k) ?? []));
  };
  const groups = [...cells].map(([label, records]) => ({
    label: label || blank,
    total: aggregate(records),
  }));
  if (spec.order !== 'source' || spec.top)
    groups.sort((a, b) => {
      const left = a.total.value,
        right = b.total.value;
      if (left === null) return right === null ? 0 : 1;
      if (right === null) return -1;
      return spec.top || spec.order === 'descending' ? right - left : left - right;
    });
  if (spec.top && groups.length > spec.top) {
    const label = unusedLabel(
      '其他',
      groups.map((r) => r.label),
    );
    const merged = groups.splice(spec.top).flatMap((r) => r.total.records);
    groups.push({ label, total: aggregate(merged) });
  }
  const rows: PivotRow[] = groups.map((g) => ({ ...g, cells: cross(g.total.records) }));
  return {
    columns: col < 0 ? [pivotNames[spec.op]] : keys.map((k) => k || blank),
    rows,
    totals: cross(all),
    grand: aggregate(all),
    population,
    percent: percent ?? false,
  };
}

export function pivotValue(value: number | null, percent: boolean) {
  if (value === null) return '';
  return String(Number((percent ? value * 100 : value).toPrecision(15))) + (percent ? '%' : '');
}
