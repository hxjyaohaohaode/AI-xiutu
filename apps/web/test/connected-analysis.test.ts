import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSheet,
  pivotReport,
  pivotSpecSchema,
  pivotValue,
  type DataTable,
} from '@ai-xiutu/contracts/office-data';
import { applyColorMatch, colorSignature, matchColor } from '@ai-xiutu/editor';
import { editableBriefDeck } from '../src/project-files/brief-presentation.js';
import { writePresentation } from '@ai-xiutu/contracts';
import { messageBlocks } from '@ai-xiutu/contracts/office-data';
const field = (args: Record<string, unknown>) =>
  pivotSpecSchema.parse({ row: '分类', value: '数量', op: 'sum', ...args });
const data: DataTable = {
  kind: 'table',
  line: 0,
  headers: ['分类', '日期', '数量', '班次'],
  rows: [
    ['陶艺', '2026-09-01', '2', '午'],
    ['陶艺', '2026-10-01', '6', '早'],
    ['书法', '2026-10-19', '50', '早'],
    ['其他', '2026-10-19', '10', '早'],
    ['', '2026-11-19', '-10', '早'],
    ['木工', '2026-12-19', '8', '早'],
    ['（空白）', '2026-12-01', '40', '午'],
    ['', '', '', ''],
  ],
  textCells: new Set([7 * 4 + 2]),
  formulas: { C7: '=2*4' },
};
test('pivot populations, weighted Top N and explicit missing values across periods and formulas', () => {
  const out = (args: Record<string, unknown>) => analyzeSheet(data, field(args));
  const cuts = out({ column: '班次', op: 'average', top: 2 });
  assert.equal(cuts.population, 7);
  assert.equal(cuts.grand.numeric, 6);
  assert.equal(cuts.grand.value, 11);
  assert.deepEqual(
    cuts.rows.map((r) => r.label),
    ['书法', '其他', '其他 ·'],
  );
  assert.equal(cuts.rows[2]!.total.value, 1.5);
  assert.deepEqual(
    cuts.rows[2]!.total.records.sort((a, b) => a - b),
    [0, 1, 4, 5, 6],
  );
  assert.equal(cuts.rows[0]!.cells[0]!.value, null);
  assert.deepEqual(
    ['count', 'sum', 'average', 'min', 'max', 'distinct'].map(
      (op) => out({ filter: { field: '分类', equals: '陶艺' }, op }).grand.value,
    ),
    [2, 8, 4, 2, 6, 2],
  );
  const range = { field: '日期', from: '2026-10-01', to: '2026-11-30' };
  for (const [grain, expected] of [
    ['day', 3],
    ['month', 2],
    ['quarter', 1],
    ['year', 1],
  ] as const) {
    const result = out({ row: '日期', grain, period: range });
    assert.equal(result.rows.length, expected);
    assert.equal(result.grand.value, 56);
  }
  assert.equal(pivotValue(0.125, true), '12.5%');
  assert.throws(
    () => analyzeSheet({ ...data, headers: ['分类', '日期', '数量', '数量'] }, field({})),
    /重名/,
  );
  assert.throws(
    () =>
      analyzeSheet(
        { ...data, rows: [['甲', '2026-02-29', '5', '早']] },
        field({ row: '日期', grain: 'month' }),
      ),
    /有效/,
  );
  assert.throws(
    () =>
      analyzeSheet(
        {
          ...data,
          rows: [
            ['甲', '', '5', '早'],
            ['甲', '', '23%', '早'],
          ],
        },
        field({}),
      ),
    /混用/,
  );
  assert.throws(
    () =>
      analyzeSheet(
        { ...data, rows: Array.from({ length: 300 }, (_, i) => [String(i), '', '1', '早']) },
        field({}),
      ),
    /分组过多/,
  );
  assert.equal(
    analyzeSheet(
      { ...data, rows: Array.from({ length: 300 }, (_, i) => [String(i), '', '1', '早']) },
      field({ top: 4 }),
    ).rows.at(-1)!.total.value,
    295,
  );
  const label = 'a\\|b\\c';
  const escaped = pivotReport(
    { ...data, rows: [[label, '', '-2', '早']] },
    field({}),
    1,
    '2026-11-29T00:00:00Z',
  );
  assert.ok(
    messageBlocks(escaped).some((block) => block.kind === 'table' && block.rows[0]?.[0] === label),
  );
});
test('report slides retain exact numbers in editable charts and notes while summary and aligned groups fit the slide', () => {
  const table = {
    kind: 'table' as const,
    line: 0,
    headers: ['活动', '班级', '数量'],
    rows: [
      ['手工', '一班', '25'],
      ['手工', '一班', '20'],
      ['手工', '一班', '25'],
      ['摄影', '一班', '30'],
    ],
  };
  const body = pivotReport(
    table,
    field({ row: '活动', column: '班级', op: 'average' }),
    3,
    '2026-11-29T07:00:00Z',
  );
  const deck = editableBriefDeck({
    id: 'deb7efbf-2f5c-4d1e-adba-236e6fcefb73',
    version: 2,
    title: '开放日',
    body,
    formatting: null,
  });
  assert.equal(deck.slides.length, 2);
  assert.ok(writePresentation(deck));
  const [summary, detail] = deck.slides;
  assert.ok(summary?.notes?.includes('源表版本 V3'));
  assert.ok(!summary?.elements.some((e) => e.kind === 'text' && e.text.includes('T07:00')));
  assert.ok(detail?.notes?.includes('23.3333333333333'));
  assert.ok(
    detail?.elements.some((e) => e.kind === 'text' && e.text === '23.33' && e.align === 'right'),
  );
});
test('color matching preserves transparent and sampled pixels and can be faded back to identity', () => {
  const photo = (values: number[]) => ({
    width: values.length / 4,
    height: 1,
    data: Uint8ClampedArray.from(values),
  });
  const target = photo([112, 104, 98, 255, 112, 104, 98, 255, 250, 10, 1, 0]);
  const reference = photo([122, 118, 110, 255, 122, 118, 110, 255, 0, 0, 0, 0]);
  const a = colorSignature(reference)!,
    b = colorSignature(target)!;
  assert.ok(a && b);
  assert.equal(colorSignature(photo([255, 255, 255, 255, 1, 5, 6, 0])), null);
  const gain = matchColor(a, b, 1),
    matched = applyColorMatch(target, gain);
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(reference.data[i]! - matched.data[i]!) <= 1);
  assert.deepEqual([...matched.data.slice(8)], [250, 10, 1, 0]);
  assert.deepEqual(applyColorMatch(target, { ...gain, protect: [112, 104, 98] }).data, target.data);
  assert.equal(applyColorMatch(target, matchColor(a, b, 0)), target);
});
