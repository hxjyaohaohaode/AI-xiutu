import { writeOfficeBlock } from '../office-content.js';
import { analyzeSheet, pivotNames, pivotValue, type PivotSpec } from './pivot.js';
import { createChartSnapshot } from './snapshot.js';
import type { DataTable } from './table.js';

function cell(value: string) {
  return value
    .replace(/(\\*)\|/g, (_, slashes: string) => slashes + slashes + '\\|')
    .replace(/[\r\n]+/g, ' ');
}
const rowText = (values: string[]) => '| ' + values.map(cell).join(' | ') + ' |';

/** Build a shareable report from selected dimensions and aggregates only. Source IDs,
 * filter text, individual answers and the drill-down index stay in the private worksheet. */
export function pivotReport(table: DataTable, spec: PivotSpec, version: number, at: string) {
  const result = analyzeSheet(table, spec);
  const print = (v: number | null) => pivotValue(v, result.percent);
  const name = pivotNames[spec.op] + (spec.value && spec.op !== 'count' ? ' · ' + spec.value : '');
  const headers = [
    spec.row,
    ...(spec.column ? result.columns : [name]),
    ...(spec.column ? ['合计'] : []),
  ];
  const grid = result.rows.map((x) => [
    x.label,
    ...x.cells.map((c) => print(c.value)),
    ...(spec.column ? [print(x.total.value)] : []),
  ]);
  const summary = [
    '参与记录 ' + result.grand.records.length + ' / ' + result.population,
    ...(spec.op === 'count' || spec.op === 'distinct' ? [] : ['有效数值 ' + result.grand.numeric]),
    name + ' ' + (print(result.grand.value) || '—'),
  ].join(' · ');
  const description = writeOfficeBlock({ kind: 'note', text: summary });
  const period = spec.period ? ' · ' + spec.period.from + ' — ' + spec.period.to : '';
  const parts = [description, '源表版本 V' + version + ' · ' + at + period];
  if (grid.length) {
    parts.push(
      [
        rowText(headers),
        rowText(headers.map(() => '---')),
        ...grid.map(rowText),
        rowText([
          '合计',
          ...result.totals.map((c) => print(c.value)),
          ...(spec.column ? [print(result.grand.value)] : []),
        ]),
      ].join('\n'),
    );
    const chartRows = result.rows
      .filter((r) => r.total.value !== null)
      .map((r) => [r.label, print(r.total.value)]);
    if (chartRows.length) {
      const data: DataTable = {
        kind: 'table',
        line: 0,
        headers: [spec.row, name],
        rows: chartRows,
      };
      const chart = createChartSnapshot(data, name.slice(0, 120), 'bar');
      parts.push(writeOfficeBlock({ kind: 'chart', chart }));
    }
  }
  const body = parts.join('\n\n');
  if (body.length > 100000) throw Error('汇总内容超过文档容量，请缩小范围。');
  return body;
}
