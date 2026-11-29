import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import {
  addProjectRecord,
  defaultSheetView,
  emptyProjectSheet,
  readProjectSheet,
  setProjectSheetView,
  editProjectCell,
  calculateSheet,
} from '@ai-xiutu/contracts/office-data';
import {
  type DocumentFormat,
  defaultLayout,
  readPresentation,
  writePresentation,
} from '@ai-xiutu/contracts';
import { matchSampleFormat } from '../src/project-files/sample-format';
import { exportContent } from '../src/project-files/export';
import { docxDocument } from '../src/file-center/convert';
import { blankWork } from '../src/project-files/create-work';
import {
  splitClip,
  gainAt,
  subtitles,
  type Clip,
  type Timeline,
} from '../src/media/timeline-model';
test('apply sample paragraph roles, preserve links, and round-trip half-point fonts and first-line/hanging indents through Word', async () => {
  const source: DocumentFormat = {
    version: 1,
    layout: { ...defaultLayout, font: 'FZKai-Z03S', size: 11 },
    paragraphs: [
      { line: 0, align: 'center', runs: [{ from: 2, to: 5, font: 'FZKai-Z03S', size: 24.5 }] },
      { line: 1, firstLine: 36, after: 7, spacing: 1, runs: [] },
      { line: 2, firstLine: -18, runs: [] },
    ],
  };
  const body = '# 计划\n实施步骤保留链接\n- 任务';
  const original: DocumentFormat = {
    version: 1,
    paragraphs: [{ line: 1, runs: [{ from: 4, to: 8, link: 'https://example.org' }] }],
  };
  const outcome = matchSampleFormat(body, original, '# 样本名\n样稿正文\n- 样例', source)!;
  assert.equal(outcome.lines, 3);
  assert.equal(outcome.format.paragraphs[1]?.runs[0]?.link, 'https://example.org');
  const bytes = new Uint8Array(
    await (await exportContent('docx', '任务', body, undefined, outcome.format)).arrayBuffer(),
  );
  const xml = strFromU8(unzipSync(bytes)['word/document.xml']!);
  assert.match(xml, /w:firstLine="720"/);
  assert.match(xml, /w:hanging="360"/);
  assert.match(xml, /w:sz w:val="49"/);
  const back = docxDocument('任务.docx', bytes);
  assert.ok(
    back.formatting?.paragraphs.some((p) => p.firstLine === 36 && p.after === 7 && p.spacing === 1),
  );
  assert.ok(back.formatting?.paragraphs.some((p) => p.firstLine === -18));
  assert.ok(
    back.formatting?.paragraphs
      .flatMap((p) => p.runs)
      .some((r) => r.size === 24.5 && r.font === 'FZKai-Z03S'),
  );
});
test('kanban and intake form preserve views, source row positions, formulas and literal responses', () => {
  const original = readProjectSheet(emptyProjectSheet(['事项', '状态', '预算']))!;
  const viewed = readProjectSheet(
    setProjectSheetView(original, { ...defaultSheetView, mode: 'form' })!,
  )!;
  const entered = readProjectSheet(addProjectRecord(viewed, ['=外部投稿', '待处理', '100'])!)!;
  assert.equal(entered.table.rows[0]![0], '=外部投稿');
  assert.equal(entered.table.formulas?.A2, undefined);
  assert.ok(entered.table.textCells?.has(3));
  assert.equal(entered.view?.mode, 'form');
  const formula = readProjectSheet(editProjectCell(entered, 2, 2, '=C2*2')!)!;
  const board = readProjectSheet(
    setProjectSheetView(formula, { ...defaultSheetView, mode: 'board', query: '待处理' })!,
  )!;
  const moved = readProjectSheet(editProjectCell(board, 1, 1, "'已完成")!)!;
  assert.equal(moved.table.rows[0]![1], '已完成');
  assert.equal(calculateSheet(moved.table).get('C3')?.value, 200);
  assert.equal(moved.view?.mode, 'board');
  assert.equal(moved.view?.query, '待处理');
});
test('website export writes semantic sections, responsive layout and safe links and excludes hidden targets', async () => {
  const work = blankWork('webpage'),
    deck = readPresentation(work.body)!;
  deck.site!.layout = 'split';
  const first = deck.slides[0]!;
  const second = { ...first, id: crypto.randomUUID(), name: '报名信息' };
  first.action = { label: '前往报名', href: '#slide-' + second.id };
  deck.slides.push(second);
  const file = await (await exportContent('html', '站点', writePresentation(deck)!)).text();
  assert.match(file, /main class="split"/);
  assert.ok(file.includes('href="#slide-' + second.id + '"'));
  assert.match(file, /前往报名/);
  second.hidden = true;
  assert.doesNotMatch(
    await (await exportContent('html', '站点', writePresentation(deck)!)).text(),
    /前往报名|报名信息/,
  );
  first.action.href = 'javascript:alert(0)';
  assert.equal(writePresentation(deck), null);
});
test('timeline uses source time for cuts and output time for gains and subtitles', () => {
  const c: Clip = {
    id: crypto.randomUUID(),
    assetId: crypto.randomUUID(),
    name: 'source',
    duration: 8,
    inPoint: 2,
    outPoint: 6,
    rate: 2,
    volume: 0.8,
    fadeIn: 1,
    fadeOut: 0.5,
    caption: '前后',
  };
  assert.equal(gainAt(c, 3), 0.4);
  assert.equal(gainAt(c, 5.5), 0.4);
  assert.equal(splitClip(c, 2), null);
  const t: Timeline = {
    id: crypto.randomUUID(),
    owner: 'guest',
    version: 0,
    title: '测试',
    format: 'wide',
    clips: splitClip(c, 4)!,
  };
  assert.match(subtitles(t, true), /00:00:01,000 --> 00:00:02,000/);
  assert.match(subtitles(t, false), /00:00:00\.000 --> 00:00:01\.000/);
});
