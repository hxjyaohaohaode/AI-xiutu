import type { DocumentLayout } from '../document-format.js';
import {
  arc,
  area,
  curveMonotoneX,
  pie,
  stack,
  stackOffsetNone,
  stackOrderNone,
  stackOffsetWiggle,
  stackOrderInsideOut,
  type SeriesPoint,
} from 'd3-shape';
import { sankey, sankeyLinkHorizontal } from 'd3-sankey';
import { xml, type DataTable } from './table.js';

import {
  chartOptions,
  chartTheme,
  label,
  legend,
  legendAttr,
  niceTicks,
  numberText,
  numeric,
  paint,
  paintFill,
  plotRight,
  point,
  referenceLines,
  seriesAttr,
  short,
  unitText,
  yAxis,
  chartCurve,
} from './chart-common.js';

function seriesData(table: DataTable) {
  if (
    table.headers.length < 2 ||
    table.headers.length > 9 ||
    table.rows.length < 3 ||
    table.rows.length > 80 ||
    table.rows.some((row) => !row[0])
  ) {
    throw new Error('图表需要 3–80 个有名称的分类及 1–8 列数据。');
  }
  const percent = numeric(table, 0, 1).percent;
  const values = table.rows.map((row, i) =>
    row.slice(1).map((_, j) => {
      const x = numeric(table, i, j + 1);
      if (x.percent !== percent || x.value < 0) throw new Error('请统一数值单位，并使用非负数据。');
      return x.value;
    }),
  );
  return { values, percent };
}

function stream(table: DataTable) {
  const { values, percent } = seriesData(table);
  const keys = table.headers.slice(1).map((_, i) => i);
  const layers = stack<number[], number>()
    .keys(keys)
    .value((row, key) => row[key]!)
    .order(stackOrderInsideOut)
    .offset(stackOffsetWiggle)(values);
  const all = layers.flat();
  const min = Math.min(...all.map((p) => p[0])),
    max = Math.max(...all.map((p) => p[1]));
  const x = (i: number) => 70 + (820 * i) / (values.length - 1);
  const y = (v: number) => 414 - (328 * (v - min)) / (max - min || 1);
  const shape = area<SeriesPoint<number[]>>()
    .curve(curveMonotoneX)
    .x((_, i) => x(i))
    .y0((p) => y(p[0]))
    .y1((p) => y(p[1]));
  const marks = layers.map(
    (layer) =>
      `<path${seriesAttr(layer.key)} fill="${paint(layer.key)}" fill-opacity=".84" d="${shape(layer) ?? ''}"><title>${xml(table.headers[layer.key + 1]!)}</title></path>`,
  );
  const stride = Math.ceil(values.length / 8);
  table.rows.forEach((row, i) => {
    if (i % stride === 0) marks.push(label(x(i), 448, short(row[0]!, 10), 'middle'));
    marks.push(
      `<rect x="${Math.max(55, x(i) - 8)}" y="84" width="16" height="334" fill="transparent"><title>${xml(
        row[0]! +
          ' · ' +
          values[i]!.map(
            (v, j) =>
              table.headers[j + 1]! +
              ' ' +
              numberText(v * (percent ? 100 : 1)) +
              (percent ? '%' : ''),
          ).join(' · '),
      )}</title></rect>`,
    );
  });
  return marks.join('') + legend(table.headers.slice(1));
}

function flow(table: DataTable) {
  if (table.headers.length !== 3 || table.rows.length > 160)
    throw new Error('桑基图需要三列：来源、去向和正数流量，最多 160 行。');
  const names = new Set<string>();
  const percent = numeric(table, 0, 2).percent;
  const links = table.rows.map((row, i) => {
    const source = row[0]!.trim(),
      target = row[1]!.trim(),
      { value, percent: unit } = numeric(table, i, 2);
    if (!source || !target || source === target || value <= 0 || unit !== percent)
      throw new Error(`第 ${i + 2} 行须提供不同的来源和去向，以及同单位的正数流量。`);
    names.add(source);
    names.add(target);
    return { source, target, value };
  });
  if (names.size > 45 || !links.length) throw new Error('桑基图需要 2–45 个节点。');
  const input = { nodes: [...names].map((name) => ({ name })), links };
  const layout = sankey<{ name: string }, object>()
    .nodeId((n) => n.name)
    .nodeWidth(14)
    .nodePadding(13)
    .extent([
      [125, 88],
      [830, 486],
    ]);
  let graph: ReturnType<typeof layout>;
  try {
    graph = layout(input);
  } catch {
    throw new Error('节点形成了循环流向，请先拆分循环。');
  }
  const linkPath = sankeyLinkHorizontal<{ name: string }, object>();
  return (
    graph.links
      .map((link) => {
        const from = link.source as (typeof graph.nodes)[number],
          to = link.target as (typeof graph.nodes)[number];
        const value = numberText(link.value * (percent ? 100 : 1)) + (percent ? '%' : '');
        return `<path d="${linkPath(link)}" fill="none" stroke="${paint(from.index!)}" stroke-opacity=".32" stroke-width="${Math.max(1, link.width!)}"><title>${xml(from.name + ' → ' + to.name + ' · ' + value)}</title></path>`;
      })
      .join('') +
    graph.nodes
      .map((n) => {
        const start = n.x0! < 480,
          x = start ? n.x0! - 7 : n.x1! + 7;
        return `<rect x="${n.x0}" y="${n.y0}" width="14" height="${Math.max(n.y1! - n.y0!, 1)}" rx="3" fill="${paint(n.index!)}"/>${label(x, (n.y1! + n.y0!) / 2 + 4, short(n.name, 12), start ? 'end' : 'start')}`;
      })
      .join('')
  );
}

function radar(table: DataTable) {
  const { values, percent } = seriesData(table);
  if (table.rows.length > 16) throw new Error('雷达图最多显示 16 个维度。');
  const max = Math.max(...values.flat()) || 1;
  const xy = (i: number, ratio = 1) => {
    const angle = (i * 2 * Math.PI) / values.length - Math.PI / 2;
    return [480 + 155 * ratio * Math.cos(angle), 255 + 155 * ratio * Math.sin(angle)] as const;
  };
  const polygon = (ratio: number) => values.map((_, i) => point(...xy(i, ratio))).join(' ');
  const grid = [0.25, 0.5, 0.75, 1].map(
    (ratio) =>
      `<polygon points="${polygon(ratio)}" fill="none" class="grid"/>${label(
        489,
        xy(0, ratio)[1] - 3,
        numberText(max * ratio * (percent ? 100 : 1)) + (percent ? '%' : ''),
      )}`,
  );
  const axes = table.rows.map((row, i) => {
    const [x, y] = xy(i),
      [tx, ty] = xy(i, 1.19);
    return `<line x1="480" y1="255" x2="${x}" y2="${y}" class="grid"/>${label(tx, ty + 5, row[0]!, 'middle')}`;
  });
  const plots = table.headers.slice(1).map((name, i) => {
    const coords = values.map((row, j) => xy(j, row[i]! / max));
    return `<polygon${seriesAttr(i)} points="${coords.map((p) => point(...p)).join(' ')}" fill="${paint(i)}" fill-opacity=".15" stroke="${paint(i)}" stroke-width="2"><title>${xml(name)}</title></polygon>${coords
      .map(
        ([x, y], j) =>
          `<circle cx="${x}" cy="${y}" r="3.6" fill="${paint(i)}"><title>${xml(table.rows[j]![0]! + ' · ' + table.rows[j]![i + 1]!)}</title></circle>`,
      )
      .join('')}`;
  });
  return [...grid, ...axes, ...plots].join('') + legend(table.headers.slice(1));
}

function scatter(table: DataTable) {
  if (table.headers.length !== 4 || !table.rows.length)
    throw new Error('三维散点图需要四列：名称、X、Y、Z。');
  const vectors = table.rows.map((row, i) => row.slice(1).map((_, j) => numeric(table, i, j + 1)));
  const ranges = [0, 1, 2].map((axis) => {
    const entries = vectors.map((row) => row[axis]!);
    if (entries.some((item) => item.percent !== entries[0]!.percent))
      throw new Error('同一坐标轴的数值单位需要一致。');
    return [
      Math.min(0, ...entries.map((x) => x.value)),
      Math.max(0, ...entries.map((x) => x.value)),
    ] as const;
  });
  const project = ([x = 0, y = 0, z = 0]: number[]) =>
    [455 + 280 * x - 212 * y, 381 + x * 43 + y * 78 - z * 266] as const;
  const line = (a: readonly number[], b: readonly number[], opacity: number) =>
    `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" class="axis" opacity="${opacity}"/>`;
  const grid = [0, 0.25, 0.5, 0.75, 1].flatMap((d) => [
    line(project([d, 0]), project([d, 1]), 0.55),
    line(project([0, d]), project([1, d]), 0.55),
  ]);
  const axes = [0, 1, 2].map((axis) => {
    const end = project([0, 1, 2].map((i) => (i === axis ? 1 : 0)));
    const [min, max] = ranges[axis]!;
    const unit = vectors[0]![axis]!.percent ? '%' : '';
    const fmt = (x: number) => numberText(x * (unit ? 100 : 1)) + unit;
    return (
      line(project([]), end, 1) +
      label(
        end[0] + (axis === 1 ? -10 : 10),
        end[1] + 4,
        table.headers[axis + 1]! + ' ' + fmt(min) + ' → ' + fmt(max),
        axis === 1 ? 'end' : 'start',
      )
    );
  });
  const dots = vectors
    .map((row, i) => {
      const norm = row.map(
        (n, j) => (n.value - ranges[j]![0]) / (ranges[j]![1] - ranges[j]![0] || 1),
      );
      return { i, norm, depth: norm[0]! + norm[1]!, p: project(norm) };
    })
    .sort((a, b) => a.depth - b.depth);
  return [
    ...grid,
    ...axes,
    ...dots.map(
      ({ i, norm, p }) =>
        line(project([norm[0]!, norm[1]!, 0]), p, 0.28) +
        `<circle cx="${p[0]}" cy="${p[1]}" r="5.5" fill="${paint(0)}" class="sep" stroke-width="1.2"><title>${xml(table.rows[i]!.join(' · '))}</title></circle>`,
    ),
  ].join('');
}


/** Two-column name/value data (pie-like charts). Values must share one unit. */
function pairs(table: DataTable, name: string, max: number, signed = false) {
  if (table.headers.length !== 2 || table.rows.length < 2 || table.rows.length > max)
    throw new Error(`${name}需要两列（名称、数值），2–${max} 行。`);
  const percent = numeric(table, 0, 1).percent;
  return {
    percent,
    items: table.rows.map((row, i) => {
      const { value, percent: unit } = numeric(table, i, 1);
      if (!row[0]!.trim() || unit !== percent || (!signed && value <= 0))
        throw new Error(`第 ${i + 2} 行需要名称和同单位的${signed ? '' : '正'}数值。`);
      return { name: row[0]!.trim(), value };
    }),
  };
}

function areaChart(table: DataTable) {
  const { values, percent } = seriesData(table);
  const options = chartOptions();
  const layout = options.layout ?? 'stacked';
  const keys = table.headers.slice(1).map((_, i) => i);
  // percent: each category sums to 100%; grouped: overlapping translucent areas from zero.
  const rows =
    layout === 'percent'
      ? values.map((row) => {
          const sum = row.reduce((a, v) => a + v, 0) || 1;
          return row.map((v) => v / sum);
        })
      : values;
  const layers =
    layout === 'grouped'
      ? keys.map((key) => Object.assign(rows.map((row) => [0, row[key]!] as [number, number]), { key }))
      : stack<number[], number>()
          .keys(keys)
          .value((row, key) => row[key]!)
          .order(stackOrderNone)
          .offset(stackOffsetNone)(rows);
  const max = layout === 'percent' ? 1 : Math.max(...layers.flat().map((p) => p[1]));
  const right = plotRight();
  const x = (i: number) => 70 + ((right - 70) * i) / (values.length - 1);
  const { y, grid } = yAxis(0, max, 86, 414, layout === 'percent' || percent);
  const shape = area<[number, number]>()
    .curve(chartCurve(true))
    .x((_, i) => x(i))
    .y0((p) => y(p[0]))
    .y1((p) => y(p[1]));
  const stride = Math.ceil(values.length / 8);
  const ticks = table.rows
    .map((row, i) => (i % stride === 0 ? label(x(i), 440, short(row[0]!, 10), 'middle', ' class="muted"') : ''))
    .join('');
  const opacity = layout === 'grouped' ? '.32' : '.82';
  const marks = layers
    .map(
      (layer) =>
        `<path${seriesAttr(layer.key)} fill="${paintFill(layer.key)}" fill-opacity="${opacity}" class="sep" stroke-width="1" d="${shape(layer as [number, number][]) ?? ''}"><title>${xml(table.headers[layer.key + 1]!)}</title></path>`,
    )
    .join('');
  const tips = table.rows
    .map(
      (row, i) =>
        `<rect x="${Math.max(70, x(i) - (right - 70) / 2 / Math.max(1, values.length - 1))}" y="86" width="${Math.min(right, x(i) + (right - 70) / 2 / Math.max(1, values.length - 1)) - Math.max(70, x(i) - (right - 70) / 2 / Math.max(1, values.length - 1))}" height="328" fill="transparent"><title>${xml(
          row[0]! + ' · ' + values[i]!.map((v, j) => table.headers[j + 1]! + ' ' + unitText(v, percent)).join(' · '),
        )}</title></rect>`,
    )
    .join('');
  const labels =
    options.labels && values.length <= 16
      ? layers
          .map((layer) =>
            layer
              .map((p, i) =>
                `<text x="${x(i)}" y="${y(p[1]) - 5}" text-anchor="middle" font-size="11" class="muted">${xml(
                  unitText(layout === 'percent' ? rows[i]![layer.key]! : values[i]![layer.key]!, layout === 'percent' || percent),
                )}</text>`,
              )
              .join(''),
          )
          .join('')
      : '';
  const totals = layers.length ? layers[layers.length - 1]!.map((p) => p[1]) : [];
  return grid + marks + labels + referenceLines(y, totals, layout === 'percent' || percent, 70, right) + ticks + tips + legend(table.headers.slice(1));
}

function donut(table: DataTable) {
  const { items, percent } = pairs(table, '环形图', 12);
  // Hidden slices stay in the list (dimmed) so they can be restored from the chart.
  const hidden = new Set(chartOptions().hidden ?? []);
  const visible = items.map((item, i) => ({ ...item, i })).filter(({ i }) => !hidden.has(i));
  const shown = visible.length ? visible : items.map((item, i) => ({ ...item, i }));
  const total = shown.reduce((sum, item) => sum + item.value, 0);
  const slices = pie<{ name: string; value: number; i: number }>().value((d) => d.value).sort(null).padAngle(0.012)(shown);
  const hole = chartOptions().hole ?? 0.58;
  const shape = arc<(typeof slices)[number]>().innerRadius(168 * hole).outerRadius(168).cornerRadius(hole ? 3 : 0);
  const marks = slices
    .map((slice) => {
      const i = slice.data.i;
      const share = slice.data.value / total;
      const [cx, cy] = shape.centroid(slice);
      const mid = (slice.startAngle + slice.endAngle) / 2;
      const lx = 330 + Math.sin(mid) * 196, ly = 280 - Math.cos(mid) * 196;
      return `<path${seriesAttr(i)} transform="translate(330 280)" d="${shape(slice) ?? ''}" fill="${paint(i)}"><title>${xml(slice.data.name + ' · ' + unitText(slice.data.value, percent) + ' · ' + numberText(share * 100) + '%')}</title></path>` +
        (share >= 0.04
          ? `<text x="${330 + cx}" y="${284 + cy}" text-anchor="middle" class="on" font-size="13" font-weight="600">${Math.round(share * 100)}%</text>` +
            label(lx, ly + 4, slice.data.name, Math.sin(mid) >= 0 ? 'start' : 'end')
          : '');
    })
    .join('');
  const list = items
    .map((item, i) => `<g${legendAttr(i)} class="legend-item"${hidden.has(i) && visible.length ? ' data-hidden="true" opacity=".38"' : ''}><circle cx="640" cy="${118 + i * 30}" r="6" fill="${paint(i)}"/>${label(654, 123 + i * 30, item.name)}<text x="900" y="${123 + i * 30}" text-anchor="end">${xml(unitText(item.value, percent))}</text></g>`)
    .join('');
  // A pie (small or no hole) has no room for the centre total.
  const centre = hole >= 0.4
    ? `<text x="330" y="276" text-anchor="middle" font-size="26" font-weight="700">${xml(unitText(total, percent))}</text><text x="330" y="300" text-anchor="middle" class="muted">合计</text>`
    : '';
  return marks + centre + list;
}

function heatmap(table: DataTable) {
  if (table.headers.length < 3 || table.headers.length > 17 || table.rows.length < 2 || table.rows.length > 24)
    throw new Error('热力图需要 2–24 行分类与 2–16 列数值。');
  let unit:boolean|undefined;
  const grid = table.rows.map((_, i) =>
    table.headers.slice(1).map((__, j) => {
      if(table.rows[i]![j+1]==='')return null;
      const n = numeric(table, i, j + 1);
      if (unit!==undefined && n.percent !== unit) throw new Error('请统一热力图的数值单位。');
      unit=n.percent;
      return n.value;
    }),
  );
  const flat = grid.flat().filter((n):n is number=>n!==null);
  if(!flat.length) throw Error('热力图至少需要一个有效数值。');
  const percent=unit??false;
  const lo = Math.min(...flat), hi = Math.max(...flat);
  const diverging = lo < 0 && hi > 0;
  const cols = grid[0]!.length, rows = grid.length;
  const left = 150, top = 92, w = (880 - left) / cols, h = Math.min(56, 340 / rows);
  // Interpolates in sRGB between a neutral and the theme's first/third colors.
  const mix = (a: number[], b: number[], t: number) => `rgb(${a.map((v, k) => Math.round(v + (b[k]! - v) * t)).join(',')})`;
  const rgb = (hex: string) => [16, 8, 0].map((sh) => (parseInt(hex.slice(1), 16) >> sh) & 255);
  const theme = chartTheme();
  const neutral = theme.background && rgb(theme.background)[0]! < 80 ? [38, 46, 58] : [244, 247, 246];
  const teal = rgb(paint(0)), warm = rgb(paint(2));
  const color = (v: number) => {
    if (diverging) {
      const m = Math.max(-lo, hi);
      return v >= 0 ? mix(neutral, teal, v / m) : mix(neutral, warm, -v / m);
    }
    return mix(neutral, teal, (v - lo) / (hi - lo || 1));
  };
  const dark = (v: number) => (diverging ? Math.abs(v) / Math.max(-lo, hi) : (v - lo) / (hi - lo || 1)) > 0.55;
  const cells = grid
    .map((row, i) =>
      row
        .map((v, j) => {
          const x = left + j * w, y = top + i * h;
          if(v===null)return `<g class="mark"><title>${xml(table.rows[i]![0]!+' · '+table.headers[j+1]!+' · 缺失')}</title><rect x="${x}" y="${y}" width="${w-2}" height="${h-2}" rx="3" fill="none" stroke="${theme.grid}"/><path d="M${x+3},${y+h-4} l${w-8},-${h-8}" stroke="${theme.grid}"/></g>`;
          const text = h >= 18 && w >= 40
            ? `<text x="${x + w / 2}" y="${y + h / 2 + 4}" text-anchor="middle" font-size="12" fill="${dark(v) === (neutral[0]! > 128) ? '#FFFFFF' : '#1F2937'}">${xml(unitText(v, percent))}</text>`
            : '';
          return `<rect x="${x}" y="${y}" width="${w - 2}" height="${h - 2}" rx="3" fill="${color(v)}"><title>${xml(table.rows[i]![0]! + ' · ' + table.headers[j + 1]! + ' · ' + unitText(v, percent))}</title></rect>${text}`;
        })
        .join(''),
    )
    .join('');
  const rowLabels = table.rows.map((row, i) => label(left - 8, top + i * h + h / 2 + 4, short(row[0]!, 12), 'end')).join('');
  const colLabels = table.headers.slice(1).map((name, j) => label(left + j * w + w / 2, top - 10, short(name, 10), 'middle')).join('');
  const scaleY = top + rows * h + 26;
  const scale = [0, 0.25, 0.5, 0.75, 1]
    .map((t) => {
      const v = diverging ? -Math.max(-lo, hi) + 2 * Math.max(-lo, hi) * t : lo + (hi - lo) * t;
      return `<rect x="${left + t * 300}" y="${scaleY}" width="74" height="10" fill="${color(v)}"/>${label(left + t * 300 + 37, scaleY + 26, unitText(v, percent), 'middle')}`;
    })
    .join('');
  return cells + rowLabels + colLabels + scale + (flat.length<rows*cols ? label(left+390,scaleY+10,'╱ 缺失','start'):'');
}

/** Squarified treemap (Bruls, Huizing, van Wijk 2000) inside a fixed rectangle. */
function squarify(values: number[], x: number, y: number, w: number, h: number) {
  const total = values.reduce((a, b) => a + b, 0);
  const scaled = values.map((v, index) => ({ index, area: (v / total) * w * h })).sort((a, b) => b.area - a.area);
  const out: { index: number; x: number; y: number; w: number; h: number }[] = [];
  const worst = (row: { area: number }[], side: number) => {
    const sum = row.reduce((a, r) => a + r.area, 0);
    const max = Math.max(...row.map((r) => r.area)), min = Math.min(...row.map((r) => r.area));
    return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  };
  let rest = scaled;
  while (rest.length) {
    const side = Math.min(w, h);
    let row = [rest[0]!];
    let i = 1;
    while (i < rest.length && worst([...row, rest[i]!], side) <= worst(row, side)) row = [...row, rest[i++]!];
    rest = rest.slice(i);
    const sum = row.reduce((a, r) => a + r.area, 0);
    if (w >= h) {
      const cw = sum / h;
      let cy = y;
      for (const r of row) { out.push({ index: r.index, x, y: cy, w: cw, h: r.area / cw }); cy += r.area / cw; }
      x += cw; w -= cw;
    } else {
      const ch = sum / w;
      let cx = x;
      for (const r of row) { out.push({ index: r.index, x: cx, y, w: r.area / ch, h: ch }); cx += r.area / ch; }
      y += ch; h -= ch;
    }
  }
  return out;
}

function treemap(table: DataTable) {
  const { items, percent } = pairs(table, '矩形树图', 40);
  const total = items.reduce((a, b) => a + b.value, 0);
  return squarify(items.map((item) => item.value), 36, 80, 888, 430)
    .map(({ index, x, y, w, h }) => {
      const item = items[index]!;
      const text = w > 70 && h > 38
        ? `<text x="${x + 10}" y="${y + 22}" class="on" font-weight="600">${xml(short(item.name, Math.max(4, Math.floor(w / 15))))}</text><text x="${x + 10}" y="${y + 40}" class="on" font-size="12" opacity=".9">${xml(unitText(item.value, percent))} · ${Math.round((item.value / total) * 100)}%</text>`
        : '';
      return `<rect${seriesAttr(index)} x="${x + 1}" y="${y + 1}" width="${Math.max(0, w - 2)}" height="${Math.max(0, h - 2)}" rx="4" fill="${paint(index)}"><title>${xml(item.name + ' · ' + unitText(item.value, percent))}</title></rect>${text}`;
    })
    .join('');
}

function funnel(table: DataTable) {
  const { items, percent } = pairs(table, '漏斗图', 10);
  const first = items[0]!.value;
  const max = Math.max(...items.map((item) => item.value));
  const step = 400 / items.length;
  const width = (v: number) => 120 + (520 * v) / max;
  return items
    .map((item, i) => {
      const top = 84 + i * step, wTop = width(item.value), wBottom = width(items[i + 1]?.value ?? item.value * 0.82);
      const points = [[480 - wTop / 2, top], [480 + wTop / 2, top], [480 + wBottom / 2, top + step - 6], [480 - wBottom / 2, top + step - 6]];
      const prev = i ? ' · 较上一步 ' + numberText((item.value / items[i - 1]!.value) * 100) + '%' : '';
      return `<polygon${seriesAttr(i)} points="${points.map(([px, py]) => point(px!, py!)).join(' ')}" fill="${paint(i)}"><title>${xml(item.name + ' · ' + unitText(item.value, percent) + prev)}</title></polygon>` +
        `<text x="480" y="${top + step / 2 + 2}" text-anchor="middle" class="on" font-weight="600">${xml(unitText(item.value, percent))}</text>` +
        label(480 - wTop / 2 - 14, top + step / 2 + 2, item.name, 'end') +
        `<text x="${480 + wTop / 2 + 14}" y="${top + step / 2 + 2}" class="muted">${numberText((item.value / first) * 100)}%</text>`;
    })
    .join('');
}

function waterfall(table: DataTable) {
  if(![2,3].includes(table.headers.length)||table.rows.length<2||table.rows.length>24)throw Error('瀑布图需要 2–24 行项目与变化值，可增加小计类型列。');
  let running=0, unit:boolean|undefined;
  const bars=table.rows.map((row,i)=>{
    const name=row[0]!.trim(),role=row[2]?.trim()||'变化',subtotal=role==='小计'||role==='subtotal';
    if(!name || (!subtotal && role!=='变化' && role!=='change'))throw Error('请填写项目名称，并将类型设为变化或小计。');
    const n=subtotal&&row[1]===''?null:numeric(table,i,1);
    if(n){if(unit!==undefined&&n.percent!==unit)throw Error('请统一瀑布图的数值单位。');unit=n.percent;}
    if(subtotal){if(n&&Math.abs(n.value-running)>1e-10*Math.max(1,Math.abs(running)))throw Error('小计须留空或等于此前变化值之和。');
      return {name,value:running,start:0,end:running,subtotal};}
    const start=running;running+=n!.value;return {name,value:n!.value,start,end:running,subtotal};
  });
  const percent=unit??false;
  const values = [0, running, ...bars.flatMap((b) => [b.start, b.end])];
  const { y, grid } = yAxis(Math.min(...values), Math.max(...values), 86, 414, percent);
  const count = bars.length + 1, band = 820 / count, w = band * 0.62;
  const x = (i: number) => 70 + band * i + (band - w) / 2;
  const marks = bars
    .map((b, i) => {
      const top = y(Math.max(b.start, b.end)), height = Math.max(1, Math.abs(y(b.start) - y(b.end)));
      const fill = b.subtotal ? paint(1) : b.value >= 0 ? paint(0) : paint(2);
      const printed=(b.subtotal?'小计 ':b.value>=0?'+':'')+unitText(b.value,percent);
      const connector = `<line x1="${x(i) + w}" x2="${x(i + 1)}" y1="${y(b.end)}" y2="${y(b.end)}" class="axis" stroke-dasharray="3 3"/>`;
      return `<rect x="${x(i)}" y="${top}" width="${w}" height="${height}" rx="${chartOptions().barRadius ?? 2}" fill="${fill}"><title>${xml(b.name+' · '+printed)}</title></rect>${connector}` +
        `<text x="${x(i) + w / 2}" y="${top - 6}" text-anchor="middle" font-size="12">${xml(printed)}</text>` +
        label(x(i) + w / 2, 440, short(b.name, 8), 'middle');
    })
    .join('');
  const totalTop = y(Math.max(0, running)), totalHeight = Math.max(1, Math.abs(y(0) - y(running)));
  return grid + marks +
    `<rect x="${x(bars.length)}" y="${totalTop}" width="${w}" height="${totalHeight}" rx="2" fill="${paint(1)}"><title>合计 · ${xml(unitText(running, percent))}</title></rect>` +
    `<text x="${x(bars.length) + w / 2}" y="${totalTop - 6}" text-anchor="middle" font-size="12" font-weight="700">${xml(unitText(running, percent))}</text>` +
    label(x(bars.length) + w / 2, 440, '合计', 'middle') +
    `<line x1="70" x2="890" y1="${y(0)}" y2="${y(0)}" class="axis"/>`;
}

/** Oblique 3D column chart: categories on X, value columns recede in depth, value as height. */
function bar3d(table: DataTable) {
  const { values, percent } = seriesData(table);
  if (table.rows.length > 12 || values[0]!.length > 6) throw new Error('三维柱状图最多 12 个分类、6 个系列。');
  const nx = values.length, ny = values[0]!.length;
  const ticks = niceTicks(0, Math.max(...values.flat()) || 1, 4);
  const top = ticks.at(-1)!;
  const depthX = Math.min(34, 150 / ny), depthY = depthX * 0.62;
  const cell = (700 - ny * depthX) / nx;
  const left = 110, floorY = 430, maxH = 270;
  const at = (gx: number, gy: number, v: number) =>
    [left + gx * cell + gy * depthX, floorY - gy * depthY - (maxH * v) / top] as const;
  const rgb = (hex: string) => [16, 8, 0].map((sh) => (parseInt(hex.slice(1), 16) >> sh) & 255);
  const mixTo = (hex: string, target: number, t: number) =>
    `rgb(${rgb(hex).map((c) => Math.round(c + (target - c) * t)).join(',')})`;
  const poly = (pts: (readonly [number, number])[], fill: string) =>
    `<polygon points="${pts.map((p) => point(...p)).join(' ')}" fill="${fill}"/>`;
  // Back wall and floor with value gridlines.
  const wall = ticks
    .map((t) => {
      const a = at(0, ny, t), b = at(nx, ny, t), c = at(0, 0, t);
      return `<line x1="${c[0]}" y1="${c[1]}" x2="${a[0]}" y2="${a[1]}" class="grid"/><line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" class="grid"/>${label(c[0] - 8, c[1] + 4, unitText(t, percent), 'end')}`;
    })
    .join('');
  const floor = poly([at(0, 0, 0), at(nx, 0, 0), at(nx, ny, 0), at(0, ny, 0)], chartTheme().grid);
  const bars: string[] = [];
  // Painter's order: farthest series first, then left to right within a series.
  for (let gy = ny - 1; gy >= 0; gy--)
    for (let gx = 0; gx < nx; gx++) {
      const v = values[gx]![gy]!, base = paint(gy);
      const x0 = gx + 0.18, x1 = gx + 0.66, d0 = gy + 0.15, d1 = gy + 0.75;
      const p = (x: number, d: number, h: number) => at(x, d, h);
      bars.push(
        `<g${seriesAttr(gy)}><title>${xml(table.rows[gx]![0]! + ' · ' + table.headers[gy + 1]! + ' · ' + unitText(v, percent))}</title>` +
          poly([p(x0, d0, 0), p(x1, d0, 0), p(x1, d0, v), p(x0, d0, v)], base) +
          poly([p(x1, d0, 0), p(x1, d1, 0), p(x1, d1, v), p(x1, d0, v)], mixTo(base, 0, 0.28)) +
          poly([p(x0, d0, v), p(x1, d0, v), p(x1, d1, v), p(x0, d1, v)], mixTo(base, 255, 0.32)) +
          '</g>',
      );
    }
  const labels = table.rows
    .map((row, gx) => {
      const p = at(gx + 0.5, 0, 0);
      return label(p[0], p[1] + 22, short(row[0]!, 8), 'middle');
    })
    .join('');
  return floor + wall + bars.join('') + labels + legend(table.headers.slice(1));
}

export type AdvancedChart = Extract<
  DocumentLayout['chart'],
  'stream' | 'sankey' | 'radar' | 'scatter3d' | 'area' | 'donut' | 'heatmap' | 'treemap' | 'funnel' | 'waterfall' | 'bar3d'
>;
/** Renderers draw only marks in native coordinates; the frame adds title, legend and theme. */
export function advancedChartBody(table: DataTable, chart: AdvancedChart) {
  if (
    !table.rows.length ||
    table.rows.length > 256 ||
    table.rows.some((row) => row.length !== table.headers.length)
  )
    throw new Error('请提供列数一致、最多 256 行的有效数据。');
  return {
    stream,
    sankey: flow,
    radar,
    scatter3d: scatter,
    area: areaChart,
    donut,
    heatmap,
    treemap,
    funnel,
    waterfall,
    bar3d,
  }[chart](table);
}
