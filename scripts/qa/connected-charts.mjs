import assert from 'node:assert/strict';
import { chartNames, createChartSnapshot, snapshotSvg } from '@ai-xiutu/contracts/office-data';
import { officeCharts, writeOfficeBlock } from '@ai-xiutu/contracts';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export async function chartProof({ f, context, origin, out, capture }) {
  const table = (headers, rows) => ({
    kind: 'table',
    line: 0,
    headers,
    rows: rows.map((row) => row.map(String)),
  });
  const categories = ['陶艺体验课程（上午场）', '编织', '水彩', '印章', '木工', '剪纸'];
  const pair = table(
    ['项目', '人数'],
    categories.map((v, i) => [v, i + 2]),
  );
  const multi = table(
    ['项目', '计划', '完成'],
    categories.map((v, i) => [v, i + 2, 9 - i]),
  );
  const dist = table(
    ['次序', '观测'],
    [0, 1, 2, 3, 4, 5, 6, 70].map((v, i) => [i + 1, v]),
  );
  const numeric = table(
    ['记录', '长度', '宽度', '人数'],
    [
      ['甲', 0, 9, 1],
      ['乙', 10, 30, 4],
      ['丙', 40, 12, 9],
    ],
  );
  const data = {
    gauge: table(
      ['项目', '数值'],
      [
        ['入场', 58],
        ['出场', 42],
      ],
    ),
    bar: multi,
    combo: multi,
    area: multi,
    stream: multi,
    radar: multi,
    bar3d: multi,
    pyramid: multi,
    dumbbell: multi,
    line: table(
      ['日期', '数量'],
      [
        ['2026-11-01', 4],
        ['2026-11-02', 7],
        ['2026-11-18', 3],
      ],
    ),
    boxplot: dist,
    histogram: dist,
    scatter: numeric,
    scatter3d: numeric,
    sankey: table(
      ['起点', '终点', '人数'],
      [
        ['报名', '线上', 30],
        ['报名', '线下', 20],
        ['线上', '完成', 22],
        ['线下', '完成', 16],
      ],
    ),
    heatmap: table(
      ['场次', '上午', '下午'],
      [
        ['陶艺', '-8', ''],
        ['织造', '0', '12'],
      ],
    ),
    waterfall: table(
      ['项目', '变动', '类型'],
      [
        ['期初', 100, '变化'],
        ['入场', 40, '变化'],
        ['离场', -15, '变化'],
        ['午间', '', '小计'],
        ['下午', 20, '变化'],
      ],
    ),
  };
  const charts = officeCharts.map((kind) =>
    createChartSnapshot(data[kind] ?? pair, chartNames[kind], kind),
  );
  const more = (name, kind, source, options) =>
    charts.push(createChartSnapshot(source, name, kind, undefined, options));
  more('按组横排', 'bar', multi, { orientation: 'horizontal', layout: 'grouped' });
  more('累计柱形', 'bar', multi, { layout: 'stacked' });
  more('重叠面积', 'area', multi, { layout: 'grouped' });
  more('累计面积', 'area', multi, { layout: 'stacked' });
  more('另设分箱', 'histogram', dist, { bins: 12 });
  for (const kind of ['pie', 'donut'])
    assert.throws(() =>
      createChartSnapshot(
        table(
          ['类别', '量'],
          [
            ['甲', -1],
            ['乙', 3],
          ],
        ),
        '无效占比',
        kind,
      ),
    );
  assert.throws(() =>
    createChartSnapshot(
      table(numeric.headers, [
        ['甲', 0, 9, -1],
        ['乙', 10, 30, 4],
      ]),
      '负大小',
      'scatter',
    ),
  );
  assert.throws(() =>
    createChartSnapshot(
      table(data.waterfall.headers, [
        ['入场', 10, '变化'],
        ['早间', 20, '小计'],
      ]),
      '错小计',
      'waterfall',
    ),
  );
  const created = await f.call('POST', '/v1/projects/' + f.projectId + '/documents', {
    title: '开放日图表资料',
    body: charts.map((chart) => writeOfficeBlock({ kind: 'chart', chart })).join('\n\n'),
  });
  assert.equal(created.statusCode, 201, created.body);
  const made = (
    await f.call('POST', '/v1/documents/' + created.json().document.id + '/share-links', {
      expiresInDays: 7,
      allowDownload: false,
    })
  ).json();
  const p = await context();
  try {
    await p.goto(origin + '/#/shared/' + made.token);
    const all = p.locator('.office-chart .chart-view');
    await all.last().waitFor();
    assert.equal(await all.count(), charts.length);
    const get = (title) => all.nth(charts.findIndex((c) => c.title === title));
    const by = (kind) => get(chartNames[kind]);
    const receipt = {};
    for (const chart of charts) {
      const fig = get(chart.title);
      await fig.locator('svg').waitFor();
      const block = fig.locator('..'),
        source = block.locator('.chart-data-table');
      await source.locator('summary').first().focus();
      await p.keyboard.press('Enter');
      const data = source.getByRole('region', { name: '源数据表' });
      await data.waitFor();
      assert.deepEqual(await data.locator('thead th').allTextContents(), chart.headers);
      assert.deepEqual(
        await data
          .locator('tbody tr')
          .evaluateAll((rows) => rows.map((r) => Array.from(r.children).map((c) => c.textContent))),
        chart.rows,
      );
      await source.locator('summary').first().press('Enter');
      receipt[chart.title] = {
        type: chart.kind,
        headers: chart.headers.length,
        rows: chart.rows.length,
      };
    }
    const circles = await by('scatter')
      .locator('circle.mark')
      .evaluateAll((nodes) =>
        nodes.map((el) => ['cx', 'cy', 'r'].map((k) => Number(el.getAttribute(k)))),
      );
    assert.equal(circles.length, 3);
    assert.ok(
      Math.abs((circles[1][0] - circles[0][0]) / (circles[2][0] - circles[0][0]) - 0.25) < 1e-5,
    );
    assert.ok(
      Math.abs((circles[2][1] - circles[0][1]) / (circles[1][1] - circles[0][1]) - 3 / 21) < 1e-5,
    );
    assert.ok(Math.abs((circles[2][2] / circles[0][2]) ** 2 - 9) < 1e-5);
    assert.ok((await by('scatter').textContent()).includes('气泡面积'));
    assert.ok((await by('line').textContent()).includes('分类轴（等距）'));
    const tips = (fig) =>
      fig
        .locator('[data-tip]')
        .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-tip')));
    const counts = (arr) =>
      arr.filter((s) => s.includes(' – ')).map((s) => Number(s.split(' · ').at(-1)));
    const a = counts(await tips(by('histogram'))),
      b = counts(await tips(get('另设分箱')));
    assert.equal(
      a.reduce((i, j) => i + j, 0),
      8,
    );
    assert.equal(
      b.reduce((i, j) => i + j, 0),
      8,
    );
    assert.notEqual(a.length, b.length);
    const box = await tips(by('boxplot'));
    assert.ok(
      box.some(
        (v) => v.includes('中位数 3.5') && v.includes('四分位 1.75–5.25') && v.includes('范围 0–6'),
      ),
    );
    assert.ok(box.some((v) => v.includes('70')));
    const heat = await tips(by('heatmap'));
    assert.ok(heat.includes('陶艺 · 下午 · 缺失') && heat.includes('织造 · 上午 · 0'));
    assert.ok((await by('heatmap').textContent()).includes('缺失'));
    const falls = await tips(by('waterfall'));
    for (const expected of ['入场 · +40', '离场 · -15', '午间 · 小计 125', '合计 · 145'])
      assert.ok(falls.includes(expected), expected);
    const sankey = await tips(by('sankey'));
    assert.ok(sankey.some((v) => v.includes('报名') && v.includes('线上') && v.includes('30')));
    const horizontal = await tips(get('按组横排'));
    assert.ok(horizontal.some((v) => v.includes(categories[0])));
    const marks = async (fig) =>
      fig.locator('svg .mark').evaluateAll((nodes) => nodes.map((n) => n.outerHTML));
    assert.notDeepEqual(await marks(by('bar')), await marks(get('累计柱形')));
    const areaPath = async (fig) =>
      fig.locator('svg path[d]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('d')));
    assert.notDeepEqual(await areaPath(get('重叠面积')), await areaPath(get('累计面积')));
    const histogram = by('histogram').locator('..').locator('.chart-data-table');
    await histogram.locator('summary').first().press('Enter');
    await histogram.locator('details > summary').press('Enter');
    assert.ok((await histogram.locator('ol li').allTextContents()).some((v) => v.includes(' – ')));
    await capture(p, histogram.locator('.chart-values'), '图表键盘数据');
    await writeFile(
      resolve(out, '有缺失值的热力图.svg'),
      snapshotSvg(charts.find((c) => c.kind === 'heatmap')),
    );
    await writeFile(
      resolve(out, '含小计的瀑布图.svg'),
      snapshotSvg(charts.find((c) => c.kind === 'waterfall')),
    );
    return {
      registered: officeCharts.length,
      variants: charts.length,
      receipts: receipt,
      keyboardTables: true,
      scatterSpacing: [0.25, 3 / 21],
      bubbleAreaRatio: 9,
      bins: [a, b],
      quartiles: [1.75, 3.5, 5.25],
      whiskers: [0, 6],
      outlier: 70,
      subtotal: 125,
      total: 145,
      missingSeparatedFromZero: true,
      negativePartsRejected: true,
      sankeyLink: 30,
      areaGroupedAndStacked: true,
      horizontalLabels: true,
    };
  } finally {
    await p.context().close();
  }
}
