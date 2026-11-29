import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { readPresentation, type PresentationSlide, type SlideElement } from '@ai-xiutu/contracts';
import { pivotReport, type PivotSpec } from '@ai-xiutu/contracts/office-data';
import { editableBriefDeck } from '../src/project-files/brief-presentation.js';
import { planReportPresentationUpdate } from '../src/project-files/report-presentation-update.js';

const id = randomUUID(),
  spec: PivotSpec = { row: '组别', value: '数量', op: 'average', order: 'source', grain: 'value' };
function source(version: number, extra: string[][] = []) {
  const body = pivotReport(
    {
      kind: 'table',
      line: 0,
      headers: ['组别', '数量'],
      rows: [['陶艺', '20'], ['织造', '40'], ...extra],
    },
    spec,
    version,
    '2026-11-29T08:00:00.000Z',
  );
  return { id, version, title: '工坊参与周报', body, formatting: null };
}
function metric(slide: PresentationSlide, text: string) {
  const found = slide.elements.find(
    (e): e is Extract<SlideElement, { kind: 'text' }> => e.kind === 'text' && e.text === text,
  );
  assert.ok(found);
  return found;
}
test('weekly presentation updates the original objects, retains artwork, notes and reordered pages and can update again', () => {
  const a = source(1),
    b = source(2, [['陶艺', '60']]),
    c = source(3, [
      ['陶艺', '60'],
      ['织造', '80'],
    ]);
  const first = editableBriefDeck(a),
    current = structuredClone(first),
    cover = current.slides[0]!;
  const element = metric(cover, '30');
  element.x += 20;
  element.color = '#652944';
  element.positionLocked = true;
  cover.notes += '\n我的私有讲稿';
  const originalChart = cover.elements.find((e) => e.kind === 'chart')!;
  assert.equal(originalChart.kind, 'chart');
  originalChart.chart.options = { theme: 'sunset' };
  current.slides.reverse();
  current.slides.push({
    id: randomUUID(),
    name: '作者的附页',
    background: '#FFFFFF',
    elements: [],
  });
  const firstPlan = planReportPresentationUpdate(current, first, a, b);
  const edited = readPresentation(firstPlan.body)!;
  assert.deepEqual(
    edited.slides.map((slide) => slide.id),
    current.slides.map((slide) => slide.id),
  );
  const revised = edited.slides[1]!;
  assert.deepEqual(metric(revised, '40'), { ...element, text: '40' });
  assert.match(revised.notes!, /V2/);
  assert.match(revised.notes!, /我的私有讲稿$/);
  assert.deepEqual(edited.slides.at(-1), current.slides.at(-1));
  const chart = revised.elements.find((e) => e.kind === 'chart')!;
  assert.equal(chart.kind, 'chart');
  assert.deepEqual(chart.chart.rows, [
    ['陶艺', '40'],
    ['织造', '40'],
  ]);
  assert.equal(chart.chart.options?.theme, 'sunset');
  const twice = readPresentation(planReportPresentationUpdate(edited, first, b, c).body)!;
  assert.equal(metric(twice.slides[1]!, '50').id, element.id);
  assert.equal(edited.source?.version, 2);
  assert.equal(twice.source?.version, 3);
  assert.equal(metric(cover, '30').text, '30');
});
test('weekly presentation refuses changed/missing data, a different grouping or source without overwriting the current copy', () => {
  const a = source(1),
    b = source(2, [['陶艺', '60']]),
    first = editableBriefDeck(a);
  for (const change of ['value', 'removed', 'chart', 'group', 'source', 'notes']) {
    const current = structuredClone(first),
      next = { ...b };
    if (change === 'value') metric(current.slides[0]!, '30').text = '手填数值';
    if (change === 'removed')
      current.slides[0]!.elements = current.slides[0]!.elements.filter(
        (el) => el.id !== metric(first.slides[0]!, '30').id,
      );
    if (change === 'chart') {
      const elt = current.slides[0]!.elements.find((el) => el.kind === 'chart')!;
      if (elt.kind === 'chart') elt.chart.rows[0]![1] = '9';
    }
    if (change === 'group') next.body = source(2, [['新增分组', '60']]).body;
    if (change === 'source') next.id = randomUUID();
    if (change === 'notes')
      current.slides[0]!.notes = current.slides[0]!.notes!.replace('参与记录', '我的修改');
    const saved = JSON.stringify(current);
    assert.throws(() => planReportPresentationUpdate(current, first, a, next));
    assert.equal(JSON.stringify(current), saved);
  }
});
