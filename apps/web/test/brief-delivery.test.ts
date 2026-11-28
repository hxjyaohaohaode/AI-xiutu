import assert from 'node:assert/strict';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { readOfficeBlock, readPresentation, writeOfficeBlock } from '@ai-xiutu/contracts';
import type { ProjectDocument } from '../src/lib/types';
import { presentationFromBrief } from '../src/project-files/brief-presentation';
import { chartSourceUpdates } from '../src/project-files/chart-source-updates';
import { exportContent } from '../src/project-files/export';
import { readOfficeLocation } from '../src/project-files/office-location';

const sheet: ProjectDocument = {
  id: crypto.randomUUID(),
  title: 'Attendance',
  version: 2,
  updatedAt: '',
  body: '| Session | Actual |\n| --- | --- |\n| Morning | 21 |\n| Afternoon | 24 |',
};
const chart = {
  kind: 'bar' as const,
  title: 'Visits',
  headers: ['Session', 'Actual'],
  rows: [
    ['Morning', '18'],
    ['Afternoon', '24'],
  ],
  source: { documentId: sheet.id, version: 1 },
  options: { theme: 'forest' as const },
};
const brief: ProjectDocument = {
  id: crypto.randomUUID(),
  title: 'Open day',
  updatedAt: '',
  version: 3,
  body:
    '## Results\nReady & approved\n' +
    writeOfficeBlock({ kind: 'chart', chart }) +
    '\n## Follow up\n- Keep the afternoon slot',
};

test('brief conversion and an approved source update preserve layout, origin, style and the immutable source', () => {
  const body = presentationFromBrief(brief),
    deck = readPresentation(body)!;
  assert.deepEqual(deck.source, { documentId: brief.id, version: 3 });
  assert.deepEqual(
    deck.slides.map((s) => s.name),
    ['Results', 'Follow up'],
  );
  const updates = chartSourceUpdates(body, [sheet]);
  assert.equal(updates?.count, 1);
  const next = readPresentation(updates!.apply())!;
  const before = deck.slides[0]!.elements.find((e) => e.kind === 'chart')!;
  const after = next.slides[0]!.elements.find((e) => e.kind === 'chart')!;
  assert.deepEqual(after, {
    ...before,
    chart: {
      ...before.chart,
      source: { documentId: sheet.id, version: 2 },
      rows: [
        ['Morning', '21'],
        ['Afternoon', '24'],
      ],
      textCells: [],
    },
  });
  assert.deepEqual(next.slides[1], deck.slides[1]);
  assert.deepEqual(next.source, deck.source);
  assert.match(brief.body, /"18"/);
  assert.equal(chartSourceUpdates(updates!.apply(), [sheet]), null);
  const refreshedProse = chartSourceUpdates(brief.body, [sheet])!.apply();
  assert.equal(readOfficeBlock(refreshedProse.split('\n')[2]!)?.kind, 'chart');
  assert.match(refreshedProse, /"21"/);
  assert.throws(
    () =>
      chartSourceUpdates(body, [
        { ...sheet, body: sheet.body.replace('Actual', 'Bookings') },
      ])!.apply(),
    /来源表格/,
  );
});

test('standalone webpage exports escaped content and the chart without private project endpoints or identifiers', async () => {
  const source = {
    ...brief,
    body: brief.body.replace('Ready & approved', 'Approved <quoted> & signed'),
  };
  const html = await (
    await exportContent('html', 'Report <draft>', presentationFromBrief(source))
  ).text();
  for (const value of [
    'Report &lt;draft&gt;',
    '&lt;quoted&gt;',
    'data:image/svg+xml',
    '<td>18</td>',
    'href="#page-2"',
  ])
    assert.ok(html.includes(value), value);
  for (const value of [sheet.id, brief.id, '/v1/', '<script'])
    assert.ok(!html.includes(value), value);
  const long = '秋'.repeat(5100);
  const deck = readPresentation(presentationFromBrief({ ...brief, body: '## 内容\n' + long }))!;
  assert.equal(
    deck.slides
      .flatMap((s) => s.elements.filter((e) => e.kind === 'text').map((e) => e.text))
      .join('')
      .match(/秋/g)?.length,
    5100,
  );
  assert.throws(
    () => presentationFromBrief({ ...brief, body: '## 分页\n' + '字'.repeat(26000) }),
    /50/,
  );
});

test('only a studio link with two valid private object IDs is a document arrival', () => {
  const query = '?project=' + sheet.id + '&document=' + brief.id;
  assert.deepEqual(readOfficeLocation('#/studio' + query), {
    projectId: sheet.id,
    documentId: brief.id,
  });
  assert.equal(readOfficeLocation('#/shared' + query), null);
  assert.equal(readOfficeLocation('#/studio?project=' + sheet.id), null);
  assert.equal(readOfficeLocation('#/studio?project=text&document=' + brief.id), null);
});

test('standard report charts export native PowerPoint series and an embedded editable workbook', async () => {
  const simple = { ...brief, body: writeOfficeBlock({ kind: 'chart', chart: { ...chart, options: undefined } }) };
  const file = await exportContent('pptx', simple.title, presentationFromBrief(simple));
  const parts = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const xml = strFromU8(parts['ppt/charts/chart1.xml']!);
  assert.match(xml, /<c:barChart>/);
  assert.match(xml, /<c:v>18<\/c:v>/);
  assert.match(xml, /<c:externalData/);
  const workbook = Object.entries(parts).find(([path]) => path.startsWith('ppt/embeddings/') && path.endsWith('.xlsx'));
  assert.ok(workbook);
  assert.match(strFromU8(unzipSync(workbook[1])['xl/worksheets/sheet1.xml']!), /<v>18<\/v>/);
});
