import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  readPresentation,
  writePresentation,
  writeOfficeBlock,
  readOfficeBlock,
} from '@ai-xiutu/contracts';
import {
  calculateSheet,
  emptyProjectSheet,
  readProjectSheet,
  pasteProjectCells,
  fillProjectCells,
  translateFormula,
} from '@ai-xiutu/contracts/office-data';
import { unzipSync, strFromU8 } from 'fflate';
import { exportContent } from '../src/project-files/export';
import { chartSourceUpdates } from '../src/project-files/chart-source-updates';
import { blankWork } from '../src/project-files/create-work';
import type { ProjectDocument } from '../src/lib/types';

test('spreadsheet range edits preserve mixed anchors, literals and exact conditional lookups through XLSX', async () => {
  const seed = readProjectSheet(emptyProjectSheet(['产品', '地区', '数量', '结果']))!;
  const data = pasteProjectCells(
    seed,
    1,
    0,
    'A*\t东\t2\t=SUMIFS(C2:C4,B2:B4,"东",A2:A4,"A~*")\nB\t西\t8\t=XLOOKUP("东",B2:B4,C2:C4,,0,-1)\nA*\t东\t4\t=COUNTIFS(B2:B4,"东",C2:C4,">2")',
  );
  const sheet = readProjectSheet(data!)!;
  const values = calculateSheet(sheet.table);
  assert.deepEqual(
    ['D2', 'D3', 'D4'].map((a) => values.get(a)?.value),
    [6, 4, 1],
  );
  const rows = pasteProjectCells(sheet, 1, 3, '=$C2+C$2+$C$2');
  const filled = readProjectSheet(fillProjectCells(readProjectSheet(rows!)!, 1, 3, 'down', 2)!)!;
  assert.equal(filled.table.formulas?.D4, '=$C4+C$2+$C$2');
  assert.equal(translateFormula('=LOG10(A1)&"A1"', 1, 1), '=LOG10(B2)&"A1"');
  assert.equal(translateFormula('=A1', -1, 0), null);
  assert.equal(pasteProjectCells(sheet, 1, 0, 'one\ttwo\nthree'), null);
  const finalBody = pasteProjectCells(
    sheet,
    1,
    3,
    '=IFS(C2=2,55,TRUE,1/0)\n=IFNA(XLOOKUP("missing",B2:B4,C2:C4),42)\n=XLOOKUP(3,C2:C4,A2:A4,"",-1)',
  );
  const finalSheet = readProjectSheet(finalBody!)!;
  assert.deepEqual(
    ['D2', 'D3', 'D4'].map((a) => calculateSheet(finalSheet.table).get(a)?.value),
    [55, 42, 'A*'],
  );
  const files = unzipSync(
    new Uint8Array(await (await exportContent('xlsx', 'Sheet', data!)).arrayBuffer()),
  );
  assert.match(strFromU8(files['xl/worksheets/sheet1.xml']!), /XLOOKUP[\s\S]+?<v>4<\/v>/);
});

test('portrait deck keeps native notes and hidden pages in PowerPoint while audience HTML omits them', async () => {
  const work = blankWork('poster'),
    deck = readPresentation(work.body)!;
  assert.equal(deck.canvas, 'portrait');
  deck.slides[0]!.notes = 'Private speaker note';
  deck.slides.push({ ...deck.slides[0]!, id: randomUUID(), hidden: true, name: 'Hidden appendix' });
  const body = writePresentation(deck)!;
  const files = unzipSync(
    new Uint8Array(await (await exportContent('pptx', 'Poster', body)).arrayBuffer()),
  );
  assert.match(strFromU8(files['ppt/notesSlides/notesSlide1.xml']!), /Private speaker note/);
  assert.match(strFromU8(files['ppt/slides/slide2.xml']!), /show="0"/);
  const dimensions = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(
    strFromU8(files['ppt/presentation.xml']!),
  )!;
  assert.ok(Math.abs(Number(dimensions[1]) / Number(dimensions[2]) - 0.8) < 0.001);
  assert.doesNotMatch(
    await (await exportContent('html', 'Poster', body)).text(),
    /Hidden appendix|Private speaker note/,
  );
});

test('refresh selected chart instances independently while pinned snapshots retain their original version', () => {
  const id = randomUUID();
  const chart = {
    kind: 'bar' as const,
    title: 'Original title',
    headers: ['月', '值'],
    rows: [['一', '1']],
    source: { documentId: id, version: 1 },
  };
  const block = (pinned = false) =>
    writeOfficeBlock({
      kind: 'chart',
      chart: { ...chart, source: { ...chart.source, mode: pinned ? 'pinned' : 'follow' } },
    });
  const body = [block(), block(), block(true)].join('\n');
  const proposal = chartSourceUpdates(body, [
    { id, title: 'Source', version: 2, body: '月,值\n一,4' } as ProjectDocument,
  ])!;
  assert.equal(proposal.count, 2);
  assert.equal(proposal.pending[0]?.count, 1);
  const changed = proposal.apply([proposal.pending[0]!.key]).split('\n').map(readOfficeBlock);
  assert.deepEqual(
    changed.map((b) => (b?.kind === 'chart' ? b.chart.rows[0]![1] : null)),
    ['4', '1', '1'],
  );
});
